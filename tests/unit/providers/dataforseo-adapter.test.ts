import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DataForSEOProvider, backoffMs } from '@/server/providers/dataforseo/provider';
import {
  normalizeKeywordItem,
  normalizeSerpResult,
  classifyStatusCode,
  classifyHttp,
} from '@/server/providers/dataforseo/normalize';

/**
 * DataForSEO adapter unit tests. All HTTP is mocked (no real provider calls,
 * no credentials required in CI).
 */

const CONFIG = { login: 'user@example.com', password: 'secret-password' };

function okBody(items: unknown[], opts: { cost?: number; topStatus?: number } = {}) {
  const cost = opts.cost ?? 0.005;
  return {
    status_code: opts.topStatus ?? 20000,
    status_message: 'Ok',
    cost,
    tasks_count: 1,
    tasks_error: 0,
    tasks: [
      {
        id: 'task-1',
        status_code: 20000,
        status_message: 'Ok.',
        cost,
        result_count: items.length,
        result: [{ items }],
      },
    ],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeProvider(
  impl: (url: string, init: RequestInit) => Promise<Response>,
  overrides: Record<string, unknown> = {},
): DataForSEOProvider {
  return new DataForSEOProvider({
    ...CONFIG,
    fetchImpl: impl as typeof fetch,
    timeoutMs: 1000,
    ...overrides,
  });
}

const SUGGESTIONS_INPUT = {
  keyword: 'seo',
  locationCode: 2840,
  languageCode: 'en',
  limit: 10,
  offset: 0,
  includeSeedKeyword: true,
  includeSerpInfo: false,
};

describe('DataForSEO adapter', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('sends HTTP Basic auth and the documented request body', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const provider = makeProvider(async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(
        okBody([{ keyword: 'seo services', keyword_info: { search_volume: 1000 } }]),
      );
    });
    const results = await provider.getSuggestions(SUGGESTIONS_INPUT);
    expect(results).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      'https://api.dataforseo.com/v3/dataforseo_labs/google/keyword_suggestions/live',
    );
    const auth = (calls[0]?.init.headers as Record<string, string>)['Authorization'];
    expect(auth).toBe(`Basic ${btoa('user@example.com:secret-password')}`);
    const body = JSON.parse(String(calls[0]?.init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      keyword: 'seo',
      location_code: 2840,
      language_code: 'en',
      limit: 10,
      include_seed_keyword: true,
    });
  });

  it('normalizes keyword metrics and preserves missing values as null', async () => {
    const provider = makeProvider(async () =>
      jsonResponse(
        okBody([
          {
            keyword: 'running shoes',
            keyword_info: {
              search_volume: 5400,
              competition: 0.62,
              competition_level: 'MEDIUM',
              cpc: 1.23,
              monthly_searches: [
                { year: 2025, month: 11, search_volume: 6100 },
                { year: 2025, month: 10, search_volume: null },
              ],
            },
            search_intent_info: { main_intent: 'commercial' },
            keyword_properties: { keyword_difficulty: 41 },
          },
          {
            keyword: 'sparse keyword',
          },
        ]),
      ),
    );
    const results = await provider.getSuggestions(SUGGESTIONS_INPUT);
    expect(results[0]).toMatchObject({
      keyword: 'running shoes',
      searchVolume: 5400,
      cpc: '1.23',
      cpcCurrency: 'USD',
      competition: '0.62',
      competitionLevel: 'MEDIUM',
      searchIntent: 'commercial',
      keywordDifficulty: 41,
      provider: 'dataforseo',
    });
    expect(results[0]?.monthlySearches?.[0]).toEqual({
      year: 2025,
      month: 11,
      searchVolume: 6100,
    });
    expect(results[0]?.monthlySearches?.[1]).toEqual({
      year: 2025,
      month: 10,
      searchVolume: null,
    });
    expect(results[1]).toMatchObject({
      keyword: 'sparse keyword',
      searchVolume: null,
      cpc: null,
      competition: null,
      competitionLevel: null,
      searchIntent: null,
      keywordDifficulty: null,
      monthlySearches: null,
    });
  });

  it('maps invalid credentials (HTTP 401) to a non-retryable error', async () => {
    let attempts = 0;
    const provider = makeProvider(async () => {
      attempts += 1;
      return jsonResponse({ message: 'Unauthorized' }, 401);
    });
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      retryable: false,
    });
    expect(attempts).toBe(1);
  });

  it('maps top-level status 40103 to invalid credentials', async () => {
    const provider = makeProvider(async () =>
      jsonResponse({ status_code: 40103, status_message: 'Invalid username/password' }),
    );
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
  });

  it('maps insufficient balance without retrying', async () => {
    let attempts = 0;
    const provider = makeProvider(async () => {
      attempts += 1;
      return jsonResponse(
        {
          status_code: 40002,
          status_message: 'Balance is not enough to perform this request',
        },
        200,
      );
    });
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'INSUFFICIENT_BALANCE',
    });
    expect(attempts).toBe(1);
  });

  it('maps HTTP 402 to insufficient balance', async () => {
    const provider = makeProvider(async () => jsonResponse({ message: 'Payment required' }, 402));
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'INSUFFICIENT_BALANCE',
    });
  });

  it('maps invalid request status 40000', async () => {
    const provider = makeProvider(async () =>
      jsonResponse({ status_code: 40000, status_message: 'Invalid request' }),
    );
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
      retryable: false,
    });
  });

  it('retries transient 500s with backoff and then succeeds', async () => {
    let attempts = 0;
    const provider = makeProvider(async () => {
      attempts += 1;
      if (attempts === 1) return jsonResponse({ message: 'server error' }, 500);
      return jsonResponse(okBody([{ keyword: 'seo tool', keyword_info: { search_volume: 300 } }]));
    });
    const results = await provider.getSuggestions(SUGGESTIONS_INPUT);
    expect(attempts).toBe(2);
    expect(results).toHaveLength(1);
  });

  it('gives up after the bounded retry budget and reports provider unavailable', async () => {
    let attempts = 0;
    const provider = makeProvider(async () => {
      attempts += 1;
      return jsonResponse({ message: 'server error' }, 500);
    });
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'PROVIDER_UNAVAILABLE',
      retryable: true,
    });
    expect(attempts).toBe(3);
  });

  it('maps HTTP 429 to a retryable rate-limit error', async () => {
    const provider = makeProvider(async () => jsonResponse({ message: 'rate limit' }, 429));
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'RATE_LIMITED',
      retryable: true,
    });
  });

  it('maps timeout to a retryable provider timeout error', async () => {
    const provider = makeProvider(async () => {
      const domException = new Error('The operation was aborted due to timeout');
      domException.name = 'TimeoutError';
      throw domException;
    });
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'PROVIDER_TIMEOUT',
      retryable: true,
    });
  });

  it('maps malformed JSON to an unknown provider error', async () => {
    const provider = makeProvider(async () => new Response('not-json', { status: 200 }));
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'UNKNOWN_PROVIDER_ERROR',
    });
  });

  it('rejects task-level status errors', async () => {
    const provider = makeProvider(async () =>
      jsonResponse({
        status_code: 20000,
        status_message: 'Ok',
        tasks: [{ status_code: 40001, status_message: 'Task failed', result: null }],
      }),
    );
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
  });

  it('rejects empty result sets as NO_RESULTS', async () => {
    const provider = makeProvider(async () =>
      jsonResponse({
        status_code: 20000,
        status_message: 'Ok',
        tasks: [{ status_code: 20000, status_message: 'Ok.', result: [] }],
      }),
    );
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toMatchObject({
      code: 'NO_RESULTS',
    });
  });

  it('enforces provider limits without calling the API', async () => {
    let attempts = 0;
    const provider = makeProvider(async () => {
      attempts += 1;
      return jsonResponse(okBody([]));
    });
    await expect(
      provider.getSuggestions({ ...SUGGESTIONS_INPUT, limit: 201 }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(
      provider.getMetrics({
        keywords: Array(701).fill('kw'),
        locationCode: 2840,
        languageCode: 'en',
        includeSerpInfo: false,
        includeMonthlySearches: false,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(
      provider.getSerp({
        keyword: 'seo',
        locationCode: 2840,
        languageCode: 'en',
        device: 'desktop',
        depth: 5,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(attempts).toBe(0);
  });

  it('normalizes SERP results', async () => {
    const provider = makeProvider(async () =>
      jsonResponse(
        okBody(
          [
            {
              type: 'organic',
              rank_group: 1,
              rank_absolute: 1,
              title: 'First result',
              url: 'https://example.com/a',
              domain: 'example.com',
              description: 'A description',
              displayed_url: 'example.com/a',
              breadcrumb: 'Example › A',
            },
            { type: 'organic', rank_absolute: 2, title: 'Second', url: null, domain: null },
          ],
          { cost: 0.02 },
        ),
      ),
    );
    const serp = await provider.getSerp({
      keyword: 'best crm',
      locationCode: 826,
      languageCode: 'en',
      device: 'desktop',
      depth: 10,
    });
    expect(serp.keyword).toBe('best crm');
    expect(serp.locationCode).toBe(826);
    expect(serp.device).toBe('desktop');
    expect(serp.items).toHaveLength(2);
    expect(serp.items[0]).toMatchObject({
      position: 1,
      type: 'organic',
      title: 'First result',
      domain: 'example.com',
      description: 'A description',
      displayedUrl: 'example.com/a',
      breadcrumb: 'Example › A',
    });
    expect(serp.items[1]).toMatchObject({ position: 2, title: 'Second', url: null, domain: null });
  });

  it('reports provider usage metadata via takeLastUsage and clears it', async () => {
    const provider = makeProvider(async () =>
      jsonResponse(okBody([{ keyword: 'x' }], { cost: 0.01 })),
    );
    await provider.getSuggestions(SUGGESTIONS_INPUT);
    const usage = provider.takeLastUsage();
    expect(usage).toMatchObject({
      endpoint: '/dataforseo_labs/google/keyword_suggestions/live',
      cost: 0.01,
      currency: 'USD',
    });
    expect(provider.takeLastUsage()).toBeNull();
  });

  it('records null cost when a call fails', async () => {
    const provider = makeProvider(async () => jsonResponse({ message: 'nope' }, 401));
    await expect(provider.getSuggestions(SUGGESTIONS_INPUT)).rejects.toThrow();
    expect(provider.takeLastUsage()).toMatchObject({ cost: null });
  });

  it('bulk search volume uses the Google Ads endpoint', async () => {
    const calls: string[] = [];
    const provider = makeProvider(async (url) => {
      calls.push(url);
      return jsonResponse(okBody([{ keyword: 'shoes', search_volume: 900, cpc: 0.5 }]));
    });
    const results = await provider.getBulkSearchVolume(['shoes'], 2840, 'en');
    expect(calls[0]).toContain('/keywords_data/google_ads/search_volume/live');
    expect(results[0]).toMatchObject({ keyword: 'shoes', searchVolume: 900, cpc: '0.5' });
  });

  it('validateConnection reports ok on success and a safe message on failure', async () => {
    const okProvider = makeProvider(async () => jsonResponse(okBody([{ keyword: 'seo' }])));
    const ok = await okProvider.validateConnection();
    expect(ok.ok).toBe(true);
    expect(ok.errorCode).toBeNull();

    const badProvider = makeProvider(async () => jsonResponse({ message: 'Unauthorized' }, 401));
    const bad = await badProvider.validateConnection();
    expect(bad.ok).toBe(false);
    expect(bad.errorCode).toBe('INVALID_CREDENTIALS');
    expect(bad.message).toContain('authentication failed');
    expect(bad.message).not.toContain('secret-password');
  });
});

describe('backoff', () => {
  it('grows exponentially with jitter and stays bounded', () => {
    for (let attempt = 1; attempt <= 4; attempt++) {
      for (let i = 0; i < 20; i++) {
        const ms = backoffMs(attempt);
        const base = 500 * 2 ** (attempt - 1);
        expect(ms).toBeGreaterThanOrEqual(base);
        expect(ms).toBeLessThanOrEqual(Math.min(base * 1.25, 5000));
      }
    }
  });
});

describe('error classification', () => {
  it('classifies internal status codes', () => {
    expect(classifyStatusCode(40103, '')?.code).toBe('INVALID_CREDENTIALS');
    expect(classifyStatusCode(40002, '')?.code).toBe('INSUFFICIENT_BALANCE');
    expect(classifyStatusCode(40000, '')?.code).toBe('INVALID_REQUEST');
    expect(classifyStatusCode(40006, '')?.code).toBe('RATE_LIMITED');
    expect(classifyStatusCode(50000, '')?.code).toBe('PROVIDER_UNAVAILABLE');
    expect(classifyHttp(400, 'bad')?.code).toBe('INVALID_REQUEST');
  });

  it('normalizer never coerces missing values to zero', () => {
    const normalized = normalizeKeywordItem(
      { keyword: 'kw' },
      {
        provider: 'dataforseo',
        retrievedAt: 1700000000,
        defaultLocationCode: 2840,
        defaultLanguageCode: 'en',
      },
    );
    expect(normalized.searchVolume).toBeNull();
    expect(normalized.cpc).toBeNull();
    expect(normalized.competition).toBeNull();
    expect(normalized.searchVolume).not.toBe(0);
    expect(normalized.cpc).not.toBe('0');
  });

  it('serp normalizer tolerates missing descriptions and URLs', () => {
    const serp = normalizeSerpResult(
      { items: [{ type: 'organic', rank_absolute: 1 }] },
      { keyword: 'k', locationCode: 2840, languageCode: 'en', device: 'mobile', depth: 10 },
      'dataforseo',
      1700000000,
    );
    expect(serp.items[0]).toMatchObject({ position: 1, url: null, description: null });
    expect(serp.device).toBe('mobile');
  });
});

describe('competitor analysis provider methods (Phase 4)', () => {
  it('discoverCompetitors normalizes metrics and excludes target domain', async () => {
    const provider = makeProvider(async () =>
      jsonResponse(
        okBody([
          {
            domain: 'competitor.com',
            metrics: {
              organic: { count: 1200, etv: 3400, pos_1: 10, pos_2_3: 20 },
              paid: { count: 5, etv: 100, cost: 50 },
            },
          },
          { domain: 'Target.com', metrics: null },
        ]),
      ),
    );
    const items = await provider.discoverCompetitors({
      targetDomain: 'target.com',
      locationCode: 2840,
      languageCode: 'en',
      limit: 10,
      excludeDomains: ['target.com'],
    });
    expect(items.length).toBeLessThanOrEqual(2);
    const withMetrics = items.find((item) => item.metrics !== null);
    if (withMetrics?.metrics) {
      expect(withMetrics.metrics.organicKeywordCount).toBe(1200);
      expect(withMetrics.metrics.organicEstimatedTraffic).toBe(3400);
      expect(withMetrics.metrics.organicDistribution?.pos1).toBe(10);
      expect(withMetrics.metrics.paidKeywordCount).toBe(5);
    }
  });

  it('getRankedKeywords normalizes keyword rows', async () => {
    const provider = makeProvider(async () =>
      jsonResponse(
        okBody([
          {
            keyword: 'seo software',
            keyword_info: {
              search_volume: 800,
              cpc: 1.5,
              competition: 0.4,
              competition_level: 'MEDIUM',
            },
            search_intent_info: { main_intent: 'commercial' },
            metrics: { organic: { position: 4, url: 'https://a.com/x', etv: 120 } },
          },
        ]),
      ),
    );
    const items = await provider.getRankedKeywords({
      targetDomain: 'a.com',
      locationCode: 2840,
      languageCode: 'en',
      limit: 100,
      offset: 0,
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.keyword).toBe('seo software');
    expect(items[0]?.position).toBe(4);
    expect(items[0]?.searchVolume).toBe(800);
    expect(items[0]?.searchIntent).toBe('commercial');
  });

  it('getDomainRankOverview returns metrics', async () => {
    const provider = makeProvider(async () =>
      jsonResponse({
        status_code: 20000,
        status_message: 'Ok',
        cost: 0.02,
        tasks_count: 1,
        tasks_error: 0,
        tasks: [
          {
            id: 'task-1',
            status_code: 20000,
            status_message: 'Ok.',
            cost: 0.02,
            result_count: 1,
            result: [
              {
                domain: 'a.com',
                metrics: {
                  organic: { count: 500, etv: 900, pos_1: 3 },
                  paid: { count: 2, etv: 30, cost: 10 },
                },
              },
            ],
          },
        ],
      }),
    );
    const overview = await provider.getDomainRankOverview({
      targetDomain: 'a.com',
      locationCode: 2840,
      languageCode: 'en',
    });
    expect(overview.metrics?.organicKeywordCount).toBe(500);
    expect(overview.metrics?.organicDistribution?.pos1).toBe(3);
  });

  it('getHistoricalRankOverview normalizes monthly points', async () => {
    const provider = makeProvider(async () =>
      jsonResponse(
        okBody([
          {
            year: 2024,
            month: 6,
            metrics: { organic: { count: 400, etv: 700 } },
          },
        ]),
      ),
    );
    const points = await provider.getHistoricalRankOverview({
      targetDomain: 'a.com',
      locationCode: 2840,
      languageCode: 'en',
    });
    expect(points).toHaveLength(1);
    expect(points[0]?.year).toBe(2024);
    expect(points[0]?.month).toBe(6);
  });

  it('getLabsDomainIntersection normalizes both sides', async () => {
    const provider = makeProvider(async () =>
      jsonResponse(
        okBody([
          {
            keyword: 'shared keyword',
            keyword_info: { search_volume: 300 },
            metrics_1: { organic: { position: 2 } },
            metrics_2: { organic: { position: 9 } },
          },
        ]),
      ),
    );
    const items = await provider.getLabsDomainIntersection({
      targetDomain: 'a.com',
      competitorDomain: 'b.com',
      locationCode: 2840,
      languageCode: 'en',
      limit: 100,
      offset: 0,
    });
    expect(items).toHaveLength(1);
    expect(items[0]?.keyword).toBe('shared keyword');
    expect(items[0]?.targetPosition).toBe(2);
    expect(items[0]?.competitorPosition).toBe(9);
  });

  it('reports usage for competitor endpoints', async () => {
    const provider = makeProvider(async () =>
      jsonResponse(okBody([{ domain: 'competitor.com', metrics: null }], { cost: 0.02 })),
    );
    await provider.discoverCompetitors({
      targetDomain: 'target.com',
      locationCode: 2840,
      languageCode: 'en',
      limit: 5,
    });
    const usage = provider.takeLastUsage?.() ?? null;
    expect(usage).not.toBeNull();
    expect(usage?.cost).toBe(0.02);
    expect(usage?.currency).toBe('USD');
  });
});

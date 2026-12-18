import type { ZodSafeParseResult } from 'zod';
import { keywordItemSchema, serpResultSchema } from './schemas';

import {
  backlinkCompetitorsRequest,
  backlinkSummaryRequest,
  backlinksRequest,
  anchorsRequest,
  domainIntersectionRequest,
  normalizeAnchorsPage,
  normalizeBacklinkCompetitors,
  normalizeBacklinkPage,
  normalizeBacklinkSummary,
  normalizeDomainIntersection,
  normalizeNewLostTimeseries,
  normalizePageIntersection,
  normalizeReferringDomainsPage,
  normalizeTimeseries,
  pageIntersectionRequest,
  referringDomainsRequest,
  timeseriesRequest,
} from './backlinks';
import {
  classifyHttp,
  extractTaskResult,
  metricsRequest,
  normalizeCompetitorItem,
  normalizeDomainOverview,
  normalizeHistoricalItem,
  normalizeIntersectionItem,
  normalizeKeywordItem,
  normalizeRankedKeywordItem,
  normalizeSerpCompetitorItem,
  normalizeSerpResult,
  competitorsRequest,
  labsDomainIntersectionRequest,
  domainRankOverviewRequest,
  rankedKeywordsRequest,
  serpCompetitorsRequest,
  serpRequest,
  suggestionsRequest,
} from './normalize';
import type { ApiEnvelope, KeywordItemRaw, TaskRaw } from './schemas';
import type {
  CompetitorAnalysisProvider,
  CompetitorDiscoveryInput,
  LabsDomainIntersectionInput,
  DomainOverviewInput,
  NormalizedCompetitor,
  NormalizedDomainOverview,
  NormalizedHistoricalOverviewPoint,
  NormalizedIntersectionKeyword,
  NormalizedRankedKeyword,
  RankedKeywordsInput,
  SerpCompetitorsInput,
} from '../types';
import {
  domainIntersectionItemSchema,
  domainRankOverviewResultSchema,
  historicalRankOverviewItemSchema,
  rankedKeywordsItemSchema,
  serpCompetitorsItemSchema,
} from './schemas';
import { ProviderConcurrencyLimiter } from '../concurrency';
import {
  ProviderError,
  type AnchorTextsInput,
  type BacklinkCompetitorsInput,
  type BacklinkRecordsInput,
  type BacklinkSummaryInput,
  type BacklinkTimeseriesInput,
  type DomainIntersectionInput,
  type KeywordMetricsInput,
  type KeywordResearchProvider,
  type KeywordSuggestionsInput,
  type NormalizedAnchorPage,
  type NormalizedBacklinkCompetitor,
  type NormalizedBacklinkPage,
  type NormalizedBacklinkSummary,
  type NormalizedDomainIntersectionItem,
  type NormalizedKeywordResult,
  type NormalizedNewLostPoint,
  type NormalizedPageIntersectionItem,
  type NormalizedReferringDomainPage,
  type NormalizedSerpResult,
  type NormalizedTimeseriesPoint,
  type PageIntersectionInput,
  type ProviderConnectionResult,
  type ProviderUsageInfo,
  type ReferringDomainsInput,
  type SerpResearchInput,
} from '../types';

/**
 * DataForSEO API v3 adapter (docs/DATAFORSEO.md).
 *
 * - HTTP Basic auth from injected credentials (never logged, never returned).
 * - Bounded retries with exponential backoff + jitter for transient failures
 *   only (network, timeout, 5xx, 429). Never retries auth/balance/validation.
 * - Request timeout via AbortSignal.
 * - All calls pass through the central concurrency limiter.
 */

const BASE_URL = 'https://api.dataforseo.com/v3';
const MAX_SUGGESTIONS_LIMIT = 200;
const MAX_METRICS_KEYWORDS = 700;
const MAX_SERP_DEPTH = 700;
const RETRYABLE_MAX_ATTEMPTS = 3;

export interface DataForSEOConfig {
  login: string;
  password: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  maxConcurrent?: number;
  timeoutMs?: number;
}

export class DataForSEOProvider implements KeywordResearchProvider, CompetitorAnalysisProvider {
  readonly name = 'dataforseo';
  private readonly limiter: ProviderConcurrencyLimiter;
  private readonly fetchImpl: typeof fetch;
  private lastUsage: ProviderUsageInfo | null = null;
  private readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly authHeader: string;

  constructor(config: DataForSEOConfig) {
    this.limiter = new ProviderConcurrencyLimiter(config.maxConcurrent ?? 4);
    this.fetchImpl = config.fetchImpl ?? fetch;
    this.now = config.now ?? Date.now;
    this.timeoutMs = config.timeoutMs ?? 30_000;
    this.authHeader = `Basic ${btoa(`${config.login}:${config.password}`)}`;
  }

  async getSuggestions(input: KeywordSuggestionsInput): Promise<NormalizedKeywordResult[]> {
    if (input.limit > MAX_SUGGESTIONS_LIMIT) {
      throw new ProviderError(
        'INVALID_REQUEST',
        `Provider limit is ${MAX_SUGGESTIONS_LIMIT} results per request`,
        false,
      );
    }
    const outcome = await this.call(
      '/dataforseo_labs/google/keyword_suggestions/live',
      suggestionsRequest(input),
    );
    const retrievedAt = Math.floor(this.now() / 1000);
    const first = outcome.result[0] ?? {};
    const items = (first.items ?? []) as unknown[];
    return items
      .map((raw) => keywordItemSchema.safeParse(raw))
      .filter((p): p is ZodSafeParseResult<KeywordItemRaw> => p.success)
      .map((p) =>
        normalizeKeywordItem(p.data as unknown as Record<string, unknown>, {
          provider: this.name,
          retrievedAt,
          defaultLocationCode: input.locationCode,
          defaultLanguageCode: input.languageCode,
        }),
      );
  }

  async getMetrics(input: KeywordMetricsInput): Promise<NormalizedKeywordResult[]> {
    if (input.keywords.length > MAX_METRICS_KEYWORDS) {
      throw new ProviderError(
        'INVALID_REQUEST',
        `Provider accepts at most ${MAX_METRICS_KEYWORDS} keywords per request`,
        false,
      );
    }
    if (input.keywords.length === 0) {
      throw new ProviderError('INVALID_REQUEST', 'At least one keyword is required', false);
    }
    const outcome = await this.call(
      '/dataforseo_labs/google/keyword_overview/live',
      metricsRequest(input),
    );
    const retrievedAt = Math.floor(this.now() / 1000);
    const first = outcome.result[0] ?? {};
    const items = (first.items ?? []) as unknown[];
    return items
      .map((raw) => keywordItemSchema.safeParse(raw))
      .filter((p): p is ZodSafeParseResult<KeywordItemRaw> => p.success)
      .map((p) =>
        normalizeKeywordItem(p.data as unknown as Record<string, unknown>, {
          provider: this.name,
          retrievedAt,
          defaultLocationCode: input.locationCode,
          defaultLanguageCode: input.languageCode,
        }),
      );
  }

  /**
   * Bulk search volume via Google Ads (flat item shape, no intent info).
   * Useful for large keyword batches; max 1000 keywords per request.
   */
  async getBulkSearchVolume(
    keywords: string[],
    locationCode: number,
    languageCode: string,
  ): Promise<NormalizedKeywordResult[]> {
    if (keywords.length === 0 || keywords.length > 1000) {
      throw new ProviderError(
        'INVALID_REQUEST',
        'Bulk search volume accepts 1..1000 keywords',
        false,
      );
    }
    const outcome = await this.call('/keywords_data/google_ads/search_volume/live', {
      keywords,
      location_code: locationCode,
      language_code: languageCode,
    });
    const retrievedAt = Math.floor(this.now() / 1000);
    const first = outcome.result[0] ?? {};
    const items = (first.items ?? []) as unknown[];
    return items
      .map((raw) => keywordItemSchema.safeParse(raw))
      .filter((p): p is ZodSafeParseResult<KeywordItemRaw> => p.success)
      .map((p) =>
        normalizeKeywordItem(p.data as unknown as Record<string, unknown>, {
          provider: this.name,
          retrievedAt,
          defaultLocationCode: locationCode,
          defaultLanguageCode: languageCode,
        }),
      );
  }

  async getSerp(input: SerpResearchInput): Promise<NormalizedSerpResult> {
    if (input.depth > MAX_SERP_DEPTH || input.depth < 10) {
      throw new ProviderError(
        'INVALID_REQUEST',
        `SERP depth must be between 10 and ${MAX_SERP_DEPTH}`,
        false,
      );
    }
    const outcome = await this.call('/serp/google/organic/live/advanced', serpRequest(input));
    const retrievedAt = Math.floor(this.now() / 1000);
    const first = outcome.result[0] ?? {};
    const parsed = serpResultSchema.safeParse(first);
    if (!parsed.success) {
      throw new ProviderError(
        'UNKNOWN_PROVIDER_ERROR',
        'DataForSEO SERP result did not match the expected shape',
        false,
      );
    }
    return normalizeSerpResult(
      parsed.data as unknown as Record<string, unknown>,
      input,
      this.name,
      retrievedAt,
    );
  }

  // -------------------------------------------------------------------------
  // Backlinks API (Phase 6) — same client, auth, limiter and retry policy.
  // -------------------------------------------------------------------------

  async getBacklinkSummary(input: BacklinkSummaryInput): Promise<NormalizedBacklinkSummary> {
    const outcome = await this.call('/backlinks/summary/live', backlinkSummaryRequest(input));
    return normalizeBacklinkSummary(outcome.result[0] ?? {}, input.target);
  }

  async getBacklinks(input: BacklinkRecordsInput): Promise<NormalizedBacklinkPage> {
    const outcome = await this.call('/backlinks/backlinks/live', backlinksRequest(input));
    return normalizeBacklinkPage(outcome.result[0] ?? {}, input.target);
  }

  async getReferringDomains(input: ReferringDomainsInput): Promise<NormalizedReferringDomainPage> {
    const outcome = await this.call(
      '/backlinks/referring_domains/live',
      referringDomainsRequest(input),
    );
    return normalizeReferringDomainsPage(outcome.result[0] ?? {}, input.target);
  }

  async getAnchorTexts(input: AnchorTextsInput): Promise<NormalizedAnchorPage> {
    const outcome = await this.call('/backlinks/anchors/live', anchorsRequest(input));
    return normalizeAnchorsPage(outcome.result[0] ?? {}, input.target);
  }

  async discoverBacklinkCompetitors(
    input: BacklinkCompetitorsInput,
  ): Promise<NormalizedBacklinkCompetitor[]> {
    const outcome = await this.call(
      '/backlinks/competitors/live',
      backlinkCompetitorsRequest(input),
    );
    return normalizeBacklinkCompetitors(outcome.result);
  }

  async getDomainIntersection(
    input: DomainIntersectionInput,
  ): Promise<NormalizedDomainIntersectionItem[]> {
    const outcome = await this.call(
      '/backlinks/domain_intersection/live',
      domainIntersectionRequest(input),
    );
    return normalizeDomainIntersection(outcome.result, input.targets.length);
  }

  async getPageIntersection(
    input: PageIntersectionInput,
  ): Promise<NormalizedPageIntersectionItem[]> {
    const outcome = await this.call(
      '/backlinks/page_intersection/live',
      pageIntersectionRequest(input),
    );
    return normalizePageIntersection(outcome.result, input.targets.length);
  }

  async getBacklinkTimeseries(
    input: BacklinkTimeseriesInput,
  ): Promise<NormalizedTimeseriesPoint[]> {
    const outcome = await this.call('/backlinks/timeseries_summary/live', timeseriesRequest(input));
    return normalizeTimeseries(outcome.result);
  }

  async getNewLostBacklinkTimeseries(
    input: BacklinkTimeseriesInput,
  ): Promise<NormalizedNewLostPoint[]> {
    const outcome = await this.call(
      '/backlinks/timeseries_new_lost_summary/live',
      timeseriesRequest(input),
    );
    return normalizeNewLostTimeseries(outcome.result);
  }

  async validateConnection(): Promise<ProviderConnectionResult> {
    const started = this.now();
    try {
      await this.call('/dataforseo_labs/google/keyword_suggestions/live', {
        keyword: 'seo',
        location_code: 2840,
        language_code: 'en',
        limit: 1,
      });
      return {
        ok: true,
        provider: this.name,
        errorCode: null,
        message: 'DataForSEO connection succeeded',
        durationMs: this.now() - started,
      };
    } catch (error) {
      const providerError =
        error instanceof ProviderError
          ? error
          : new ProviderError('UNKNOWN_PROVIDER_ERROR', 'Connection test failed');
      return {
        ok: false,
        provider: this.name,
        errorCode: providerError.code,
        message: safeMessage(providerError),
        durationMs: this.now() - started,
      };
    }
  }

  // -------------------------------------------------------------------------
  // Competitor analysis (Phase 4) — DataForSEO Labs endpoints. Same HTTP
  // client, auth, retries, concurrency limiter and usage tracking as above.
  // -------------------------------------------------------------------------

  async discoverCompetitors(input: CompetitorDiscoveryInput): Promise<NormalizedCompetitor[]> {
    if (input.limit < 1 || input.limit > 1000) {
      throw new ProviderError(
        'INVALID_REQUEST',
        'Discovery limit must be between 1 and 1000',
        false,
      );
    }
    const outcome = await this.call(
      '/dataforseo_labs/google/competitors_domain/live',
      competitorsRequest(input),
    );
    const retrievedAt = Math.floor(this.now() / 1000);
    const items = (outcome.result[0]?.items ?? []) as unknown[];
    const excluded = new Set((input.excludeDomains ?? []).map((d) => d.toLowerCase()));
    return items
      .map((raw) => normalizeCompetitorItem(raw, this.name, retrievedAt))
      .filter((c): c is NormalizedCompetitor => c !== null)
      .filter((c) => c.domain.toLowerCase() !== input.targetDomain.toLowerCase())
      .filter((c) => !excluded.has(c.domain.toLowerCase()));
  }

  async getRankedKeywords(input: RankedKeywordsInput): Promise<NormalizedRankedKeyword[]> {
    if (input.limit < 1 || input.limit > 1000) {
      throw new ProviderError(
        'INVALID_REQUEST',
        'Ranked keywords limit must be between 1 and 1000',
        false,
      );
    }
    const outcome = await this.call(
      '/dataforseo_labs/google/ranked_keywords/live',
      rankedKeywordsRequest(input),
    );
    const retrievedAt = Math.floor(this.now() / 1000);
    const items = (outcome.result[0]?.items ?? []) as unknown[];
    return items
      .map((raw) => {
        const parsed = rankedKeywordsItemSchema.safeParse(raw);
        return parsed.success ? normalizeRankedKeywordItem(parsed.data, retrievedAt) : null;
      })
      .filter((v): v is NormalizedRankedKeyword => v !== null);
  }

  async getLabsDomainIntersection(
    input: LabsDomainIntersectionInput,
  ): Promise<NormalizedIntersectionKeyword[]> {
    if (input.limit < 1 || input.limit > 1000) {
      throw new ProviderError(
        'INVALID_REQUEST',
        'Intersection limit must be between 1 and 1000',
        false,
      );
    }
    const outcome = await this.call(
      '/dataforseo_labs/google/domain_intersection/live',
      labsDomainIntersectionRequest(input),
    );
    const retrievedAt = Math.floor(this.now() / 1000);
    const items = (outcome.result[0]?.items ?? []) as unknown[];
    return items
      .map((raw) => {
        const parsed = domainIntersectionItemSchema.safeParse(raw);
        return parsed.success ? normalizeIntersectionItem(parsed.data, retrievedAt) : null;
      })
      .filter((v): v is NormalizedIntersectionKeyword => v !== null);
  }

  async getDomainRankOverview(input: DomainOverviewInput): Promise<NormalizedDomainOverview> {
    const outcome = await this.call(
      '/dataforseo_labs/google/domain_rank_overview/live',
      domainRankOverviewRequest(input),
    );
    const retrievedAt = Math.floor(this.now() / 1000);
    const first = outcome.result[0] ?? {};
    const parsed = domainRankOverviewResultSchema.safeParse(first);
    if (!parsed.success) {
      throw new ProviderError(
        'UNKNOWN_PROVIDER_ERROR',
        'DataForSEO domain rank overview result did not match the expected shape',
        false,
      );
    }
    return normalizeDomainOverview(parsed.data, retrievedAt);
  }

  async getHistoricalRankOverview(
    input: DomainOverviewInput,
  ): Promise<NormalizedHistoricalOverviewPoint[]> {
    const outcome = await this.call(
      '/dataforseo_labs/google/historical_rank_overview/live',
      domainRankOverviewRequest(input),
    );
    const items = (outcome.result[0]?.items ?? []) as unknown[];
    return items
      .map((raw) => {
        const parsed = historicalRankOverviewItemSchema.safeParse(raw);
        return parsed.success ? normalizeHistoricalItem(parsed.data) : null;
      })
      .filter((v): v is NormalizedHistoricalOverviewPoint => v !== null);
  }

  async getSerpCompetitors(input: SerpCompetitorsInput): Promise<NormalizedCompetitor[]> {
    if (input.limit < 1 || input.limit > 700) {
      throw new ProviderError(
        'INVALID_REQUEST',
        'SERP competitors limit must be between 1 and 700',
        false,
      );
    }
    const outcome = await this.call(
      '/dataforseo_labs/google/serp_competitors/live',
      serpCompetitorsRequest(input),
    );
    const retrievedAt = Math.floor(this.now() / 1000);
    const items = (outcome.result[0]?.items ?? []) as unknown[];
    return items
      .map((raw) => {
        const parsed = serpCompetitorsItemSchema.safeParse(raw);
        return parsed.success ? normalizeSerpCompetitorItem(parsed.data, retrievedAt) : null;
      })
      .filter((v): v is NormalizedCompetitor => v !== null);
  }

  private async call(
    endpoint: string,
    body: Record<string, unknown>,
  ): Promise<{
    envelope: ApiEnvelope;
    task: TaskRaw;
    result: Record<string, unknown>[];
    cost: number | null;
  }> {
    let lastError: ProviderError = new ProviderError(
      'UNKNOWN_PROVIDER_ERROR',
      'Provider call failed',
    );
    const startedAt = this.now();
    for (let attempt = 1; attempt <= RETRYABLE_MAX_ATTEMPTS; attempt++) {
      await this.limiter.acquire();
      try {
        const response = await this.fetchImpl(`${BASE_URL}${endpoint}`, {
          method: 'POST',
          headers: {
            Authorization: this.authHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        if (!response.ok) {
          const text = await response.text();
          lastError = classifyHttp(response.status, text);
        } else {
          const json: unknown = await response.json().catch(() => null);
          if (json === null) {
            lastError = new ProviderError(
              'UNKNOWN_PROVIDER_ERROR',
              'DataForSEO returned invalid JSON',
              true,
            );
          } else {
            const outcome = extractTaskResult(json);
            const cost = outcome.envelope.cost ?? outcome.task.cost ?? null;
            this.lastUsage = {
              endpoint,
              cost,
              currency: 'USD',
              durationMs: this.now() - startedAt,
            };
            return {
              envelope: outcome.envelope,
              task: outcome.task,
              result: outcome.result,
              cost,
            };
          }
        }
      } catch (error) {
        if (error instanceof ProviderError) {
          lastError = error;
        } else if (error instanceof Error && error.name === 'TimeoutError') {
          lastError = new ProviderError('PROVIDER_TIMEOUT', 'DataForSEO request timed out', true);
        } else if (error instanceof Error) {
          lastError = new ProviderError(
            'PROVIDER_UNAVAILABLE',
            `Network failure: ${error.message}`,
            true,
          );
        }
      } finally {
        this.limiter.release();
      }

      if (!lastError.retryable || attempt === RETRYABLE_MAX_ATTEMPTS) break;
      await sleep(backoffMs(attempt));
    }
    this.lastUsage = {
      endpoint,
      cost: null,
      currency: 'USD',
      durationMs: this.now() - startedAt,
    };
    throw lastError;
  }

  /**
   * Provider-reported usage metadata for the most recent call made through
   * this adapter (cost, endpoint, duration). Consumed once by the usage
   * tracking service so retries/queue redelivery do not double-count.
   */
  takeLastUsage(): ProviderUsageInfo | null {
    const usage = this.lastUsage;
    this.lastUsage = null;
    return usage;
  }
}

export function backoffMs(attempt: number): number {
  const base = 500 * 2 ** (attempt - 1);
  const jitter = Math.random() * base * 0.25;
  return Math.min(base + jitter, 5_000);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Safe, user-displayable message without provider internals or credentials. */
export function safeMessage(error: ProviderError): string {
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'DataForSEO authentication failed. Check the provider credentials configured by the administrator.';
    case 'INSUFFICIENT_BALANCE':
      return 'The provider account has insufficient balance. Contact the administrator.';
    case 'RATE_LIMITED':
      return 'The provider is rate limiting requests. Try again shortly.';
    case 'INVALID_REQUEST':
      return 'The research request was not valid for the provider.';
    case 'PROVIDER_TIMEOUT':
    case 'PROVIDER_UNAVAILABLE':
      return 'The provider is temporarily unavailable. Try again shortly.';
    case 'NO_RESULTS':
      return 'No results were found for this research.';
    default:
      return 'An unexpected provider error occurred.';
  }
}

export const DATAFORSEO_LIMITS = {
  suggestionsLimit: MAX_SUGGESTIONS_LIMIT,
  metricsKeywords: MAX_METRICS_KEYWORDS,
  serpDepthMax: MAX_SERP_DEPTH,
};

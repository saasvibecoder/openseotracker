import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { seedTenant } from '../helpers/seed';
import { createDb } from '@/db/client';
import { AuditService } from '@/server/application/audit-service';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { ProjectRepository } from '@/server/infrastructure/db/tenant-repositories';
import { ProjectService } from '@/server/application/project-service';
import {
  KeywordResearchRepository,
  ProviderUsageRepository,
  ResearchExportRepository,
} from '@/server/infrastructure/db/keyword-research-repository';
import {
  KeywordResearchService,
  ProviderNotConfiguredError,
  ProviderUsageService,
  ResearchHistoryService,
} from '@/server/application/keyword-research-service';
import {
  KeywordExportService,
  buildKeywordCsv,
  csvEscape,
} from '@/server/application/keyword-export-service';
import { R2Storage } from '@/server/infrastructure/storage';
import { NotFoundError, ForbiddenError } from '@/server/domain/errors';
import {
  ProviderError,
  type KeywordMetricsInput,
  type KeywordResearchProvider,
  type NormalizedKeywordResult,
  type NormalizedSerpResult,
  type ProviderConnectionResult,
  type SerpResearchInput,
} from '@/server/providers/types';
import type { Principal } from '@/server/domain/principal';

/** Phase 2 integration tests: persistence, tenant isolation, exports, usage. */

function makePrincipal(
  userId: string,
  orgId: string | null,
  role: 'owner' | 'admin' | 'member' | 'viewer',
): Principal {
  return {
    userId,
    email: `${userId}@test.local`,
    name: 'T',
    sessionId: 's1',
    membership: orgId ? { orgId, role } : null,
  };
}

function keywordResult(keyword: string, searchVolume: number | null): NormalizedKeywordResult {
  return {
    keyword,
    locationCode: 2840,
    languageCode: 'en',
    searchVolume,
    cpc: searchVolume === null ? null : '1.50',
    cpcCurrency: searchVolume === null ? null : 'USD',
    competition: searchVolume === null ? null : '0.5',
    competitionLevel: searchVolume === null ? null : 'MEDIUM',
    searchIntent: searchVolume === null ? null : 'informational',
    monthlySearches: null,
    keywordDifficulty: null,
    provider: 'fake',
    providerUpdatedAt: null,
    retrievedAt: 1700000000,
  };
}

function makeProvider(
  results: NormalizedKeywordResult[],
  cost: number | null = 0.01,
): KeywordResearchProvider {
  return {
    name: 'fake',
    takeLastUsage: () => ({ endpoint: '/fake/endpoint', cost, currency: 'USD', durationMs: 5 }),
    async getSuggestions(): Promise<NormalizedKeywordResult[]> {
      return results;
    },
    async getMetrics(_input: KeywordMetricsInput): Promise<NormalizedKeywordResult[]> {
      return results;
    },
    async getSerp(input: SerpResearchInput): Promise<NormalizedSerpResult> {
      return {
        keyword: input.keyword,
        locationCode: input.locationCode,
        languageCode: input.languageCode,
        device: input.device,
        retrievedAt: 1700000000,
        totalResults: 2,
        providerUpdatedAt: null,
        items: [
          {
            position: 1,
            type: 'organic',
            title: 'A',
            url: 'https://a.example/',
            domain: 'a.example',
            description: null,
            displayedUrl: null,
            breadcrumb: null,
            additionalData: null,
          },
          {
            position: 2,
            type: 'organic',
            title: 'B',
            url: null,
            domain: null,
            description: null,
            displayedUrl: null,
            breadcrumb: null,
            additionalData: null,
          },
        ],
      };
    },
    async validateConnection(): Promise<ProviderConnectionResult> {
      return { ok: true, provider: 'fake', errorCode: null, message: 'ok', durationMs: 1 };
    },
  };
}

interface Ctx {
  db: DatabaseSync;
  researches: KeywordResearchRepository;
  usage: ProviderUsageRepository;
  exports: ResearchExportRepository;
  projects: ProjectService;
  orgA: string;
  orgB: string;
  userA: string;
  userB: string;
  projectA: string;
}

async function buildCtx(): Promise<Ctx> {
  const db = new DatabaseSync(':memory:');
  await applyMigrations(db);
  const drizzle = createDb(createD1Adapter(db));

  const a = seedTenant(db, {
    orgId: 'org-a',
    orgSlug: 'org-a',
    role: 'owner',
    withProject: { projectId: 'proj-a' },
  });
  const b = seedTenant(db, { orgId: 'org-b', orgSlug: 'org-b', role: 'owner' });

  const audit = new AuditService(new AuditEventRepository(drizzle));
  const projects = new ProjectService(new ProjectRepository(drizzle), audit);
  return {
    db,
    researches: new KeywordResearchRepository(drizzle),
    usage: new ProviderUsageRepository(drizzle),
    exports: new ResearchExportRepository(drizzle),
    projects,
    orgA: a.orgId,
    orgB: b.orgId,
    userA: a.userId,
    userB: b.userId,
    projectA: a.projectId ?? 'proj-a',
  };
}

let ctx: Ctx;
beforeEach(async () => {
  ctx = await buildCtx();
});

function makeService(provider: KeywordResearchProvider | null) {
  return new KeywordResearchService(provider, ctx.researches, ctx.usage, ctx.projects);
}

describe('research persistence', () => {
  it('creates a research, persists results, snapshots, and completes', async () => {
    const service = makeService(
      makeProvider([keywordResult('seo tool', 1200), keywordResult('seo software', 300)]),
    );
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const result = await service.runSuggestions(principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      keyword: 'seo',
      locationCode: 2840,
      languageCode: 'en',
      limit: 10,
      offset: 0,
      includeSeedKeyword: true,
      includeSerpInfo: false,
    });

    expect(result.research.status).toBe('completed');
    expect(result.research.totalResults).toBe(2);
    expect(result.results.map((r) => r.keyword)).toEqual(['seo tool', 'seo software']);
    expect(result.results[0]?.searchVolume).toBe(1200);
    expect(result.research.locationName).toBe('United States');

    const history = new ResearchHistoryService(ctx.researches, ctx.projects);
    const reopened = await history.get(principal, ctx.orgA, result.research.id);
    expect(reopened.results).toHaveLength(2);
    expect(reopened.research.status).toBe('completed');
  });

  it('records a success usage event with provider-reported cost', async () => {
    const service = makeService(makeProvider([keywordResult('kw', 10)], 0.012));
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await service.runSuggestions(principal, {
      orgId: ctx.orgA,
      keyword: 'kw',
      locationCode: 2840,
      languageCode: 'en',
      limit: 10,
      offset: 0,
      includeSeedKeyword: true,
      includeSerpInfo: false,
    });
    const summary = await ctx.usage.summary(ctx.orgA, {});
    expect(summary.totalRequests).toBe(1);
    expect(summary.successCount).toBe(1);
    expect(summary.keywordsResearched).toBe(1);
    expect(summary.totalCost).toBeCloseTo(0.012);
  });

  it('records failed provider calls without inventing a cost and marks research failed', async () => {
    const failing = makeProvider([]);
    const service = makeService({
      ...failing,
      takeLastUsage: () => null,
      async getSuggestions() {
        throw new ProviderError('INSUFFICIENT_BALANCE', 'balance', false);
      },
    });
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await expect(
      service.runSuggestions(principal, {
        orgId: ctx.orgA,
        keyword: 'kw',
        locationCode: 2840,
        languageCode: 'en',
        limit: 10,
        offset: 0,
        includeSeedKeyword: true,
        includeSerpInfo: false,
      }),
    ).rejects.toThrow('insufficient balance');
    const summary = await ctx.usage.summary(ctx.orgA, {});
    expect(summary.totalRequests).toBe(1);
    expect(summary.errorCount).toBe(1);
    expect(summary.totalCost).toBeNull();
    const history = new ResearchHistoryService(ctx.researches, ctx.projects);
    const list = await history.list(principal, ctx.orgA, { page: 1, pageSize: 10 });
    expect(list.items[0]?.status).toBe('failed');
  });

  it('persists metric snapshots append-only', async () => {
    const service = makeService(makeProvider([keywordResult('kw', 100)]));
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await service.runMetrics(principal, {
      orgId: ctx.orgA,
      keywords: ['kw'],
      locationCode: 2840,
      languageCode: 'en',
      includeSerpInfo: false,
      includeMonthlySearches: true,
    });
    await service.runMetrics(principal, {
      orgId: ctx.orgA,
      keywords: ['kw'],
      locationCode: 2840,
      languageCode: 'en',
      includeSerpInfo: false,
      includeMonthlySearches: true,
    });
    const rows = ctx.db
      .prepare('SELECT COUNT(*) AS c FROM keyword_metrics_snapshots WHERE org_id = ?')
      .get(ctx.orgA) as { c: number };
    expect(rows.c).toBe(2);
  });

  it('persists SERP snapshots and items and reopens them without provider calls', async () => {
    let serpCalls = 0;
    const base = makeProvider([]);
    const provider: KeywordResearchProvider = {
      ...base,
      async getSerp(input) {
        serpCalls += 1;
        return base.getSerp(input);
      },
    };
    const service = makeService(provider);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const run = await service.runSerp(principal, {
      orgId: ctx.orgA,
      keyword: 'crm',
      locationCode: 2840,
      languageCode: 'en',
      device: 'desktop',
      depth: 10,
    });
    expect(run.serp?.items).toHaveLength(2);

    serpCalls = 0;
    const history = new ResearchHistoryService(ctx.researches, ctx.projects);
    const reopened = await history.get(principal, ctx.orgA, run.research.id);
    expect(reopened.serp?.items.map((i) => i.position)).toEqual([1, 2]);
    expect(serpCalls).toBe(0);
  });

  it('inserts keyword results idempotently on redelivery', async () => {
    const research = await ctx.researches.create({
      id: 'res-1',
      orgId: ctx.orgA,
      projectId: null,
      userId: ctx.userA,
      seedKeyword: 'kw',
      researchType: 'suggestions',
      locationCode: 2840,
      locationName: 'United States',
      languageCode: 'en',
    });
    const normalized = [keywordResult('kw', 100), keywordResult('kw2', 50)];
    await ctx.researches.insertResults(research, normalized);
    await ctx.researches.insertResults(research, normalized);
    const rows = await ctx.researches.listResults('res-1');
    expect(rows).toHaveLength(2);
  });

  it('summarizes usage by endpoint and project', async () => {
    const service = makeService(makeProvider([keywordResult('kw', 10)], 0.02));
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await service.runSuggestions(principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      keyword: 'kw',
      locationCode: 2840,
      languageCode: 'en',
      limit: 10,
      offset: 0,
      includeSeedKeyword: true,
      includeSerpInfo: false,
    });
    await service.runSerp(principal, {
      orgId: ctx.orgA,
      keyword: 'kw',
      locationCode: 2840,
      languageCode: 'en',
      device: 'desktop',
      depth: 10,
    });
    const usageService = new ProviderUsageService(ctx.usage);
    const summary = await usageService.summary(principal, ctx.orgA, {});
    expect(summary.totalRequests).toBe(2);
    const fakeEndpoint = summary.byEndpoint.find((e) => e.endpoint === '/fake/endpoint');
    expect(fakeEndpoint?.requests).toBe(2);
    expect(fakeEndpoint?.cost).toBeCloseTo(0.04);
    expect(summary.byProject.map((p) => p.projectId)).toContain(ctx.projectA);
  });
});

describe('provider gating and authorization', () => {
  it('fails with a safe error when the provider is not configured', async () => {
    const service = makeService(null);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await expect(
      service.runSuggestions(principal, {
        orgId: ctx.orgA,
        keyword: 'kw',
        locationCode: 2840,
        languageCode: 'en',
        limit: 10,
        offset: 0,
        includeSeedKeyword: true,
        includeSerpInfo: false,
      }),
    ).rejects.toBeInstanceOf(ProviderNotConfiguredError);
  });

  it('rejects research against another organization project', async () => {
    const service = makeService(makeProvider([keywordResult('kw', 1)]));
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await expect(
      service.runSuggestions(principal, {
        orgId: ctx.orgA,
        projectId: 'proj-b-org',
        keyword: 'kw',
        locationCode: 2840,
        languageCode: 'en',
        limit: 10,
        offset: 0,
        includeSeedKeyword: true,
        includeSerpInfo: false,
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('viewers cannot list usage? — viewers can read; unknown org cannot', async () => {
    const usageService = new ProviderUsageService(ctx.usage);
    const viewer = makePrincipal(ctx.userA, ctx.orgA, 'viewer');
    await expect(usageService.summary(viewer, ctx.orgA, {})).resolves.toBeTruthy();
    const outsider = makePrincipal(ctx.userA, null, 'owner');
    await expect(usageService.summary(outsider, ctx.orgA, {})).rejects.toBeInstanceOf(Error);
  });
});

describe('tenant isolation', () => {
  it('org B cannot read org A research, results, SERP, exports, or usage', async () => {
    const service = makeService(makeProvider([keywordResult('kw', 10)], 0.01));
    const ownerA = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const run = await service.runSuggestions(ownerA, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      keyword: 'kw',
      locationCode: 2840,
      languageCode: 'en',
      limit: 10,
      offset: 0,
      includeSeedKeyword: true,
      includeSerpInfo: false,
    });
    const exportResult = await new KeywordExportService(ctx.researches, ctx.exports, null).create(
      ownerA,
      ctx.orgA,
      run.research.id,
    );

    const history = new ResearchHistoryService(ctx.researches, ctx.projects);
    const ownerB = makePrincipal(ctx.userB, ctx.orgB, 'owner');

    await expect(ctx.researches.findByIdInOrg(ctx.orgB, run.research.id)).resolves.toBeNull();
    await expect(history.get(ownerB, ctx.orgB, run.research.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(ctx.researches.getSerpSnapshot(ctx.orgB, run.research.id)).resolves.toBeNull();

    await service.runSerp(ownerA, {
      orgId: ctx.orgA,
      keyword: 'kw',
      locationCode: 2840,
      languageCode: 'en',
      device: 'desktop',
      depth: 10,
    });
    await expect(ctx.researches.getSerpSnapshot(ctx.orgB, run.research.id)).resolves.toBeNull();

    await expect(ctx.exports.findByIdInOrg(ctx.orgB, exportResult.export.id)).resolves.toBeNull();
    await expect(
      new KeywordExportService(ctx.researches, ctx.exports, null).download(
        ownerB,
        ctx.orgB,
        exportResult.export.id,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    const usageService = new ProviderUsageService(ctx.usage);
    const summaryB = await usageService.summary(ownerB, ctx.orgB, {});
    expect(summaryB.totalRequests).toBe(0);

    const listB = await history.list(ownerB, ctx.orgB, { page: 1, pageSize: 10 });
    expect(listB.items).toHaveLength(0);
  });

  it('a membership-less principal cannot read org data', async () => {
    const history = new ResearchHistoryService(ctx.researches, ctx.projects);
    const ghost = makePrincipal(ctx.userB, null, 'owner');
    await expect(history.list(ghost, ctx.orgA, { page: 1, pageSize: 10 })).rejects.toBeInstanceOf(
      Error,
    );
  });

  it('users from org B cannot create research scoped to org A project ids they guess', async () => {
    const service = makeService(makeProvider([keywordResult('kw', 1)]));
    const ownerB = makePrincipal(ctx.userB, ctx.orgB, 'owner');
    await expect(
      service.runSuggestions(ownerB, {
        orgId: ctx.orgA,
        projectId: ctx.projectA,
        keyword: 'kw',
        locationCode: 2840,
        languageCode: 'en',
        limit: 10,
        offset: 0,
        includeSeedKeyword: true,
        includeSerpInfo: false,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('CSV export', () => {
  it('generates correct headers and content with Unicode and escaping', async () => {
    const research = await ctx.researches.create({
      id: 'res-x',
      orgId: ctx.orgA,
      projectId: null,
      userId: ctx.userA,
      seedKeyword: 'safe "kw", with comma',
      researchType: 'suggestions',
      locationCode: 2840,
      locationName: 'United States',
      languageCode: 'en',
    });
    await ctx.researches.insertResults(research, [
      { ...keywordResult('café, "crème" keyword', 100) },
      { ...keywordResult('=SUM(A1)', null) },
    ]);
    const stored = (await ctx.researches.findByIdInOrg(ctx.orgA, 'res-x'))!;
    const csv = buildKeywordCsv(stored, await ctx.researches.listResults('res-x'));
    const lines = csv.split('\r\n');
    expect(lines[0]).toBe(
      'Keyword,Location,Language,Search Volume,CPC,CPC Currency,Competition,Competition Level,Search Intent,Provider Updated At,Retrieved At',
    );
    expect(lines[1]).toContain('"café, ""crème"" keyword"');
    expect(lines[2]).toContain("'=SUM(A1)");
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('escapes formula-injection and preserves line breaks in cells', () => {
    expect(csvEscape('=cmd')).toBe("'=cmd");
    expect(csvEscape('+1')).toBe("'+1");
    expect(csvEscape('-1')).toBe("'-1");
    expect(csvEscape('@x')).toBe("'@x");
    expect(csvEscape('a\nb')).toBe('"a\nb"');
    expect(csvEscape('plain')).toBe('plain');
  });

  it('creates an export with metadata and downloads it authorized', async () => {
    const service = makeService(makeProvider([keywordResult('kw', 10)], 0.01));
    const ownerA = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const run = await service.runSuggestions(ownerA, {
      orgId: ctx.orgA,
      keyword: 'kw',
      locationCode: 2840,
      languageCode: 'en',
      limit: 10,
      offset: 0,
      includeSeedKeyword: true,
      includeSerpInfo: false,
    });
    const exportService = new KeywordExportService(ctx.researches, ctx.exports, null);
    const created = await exportService.create(ownerA, ctx.orgA, run.research.id);
    expect(created.export.status).toBe('completed');
    expect(created.export.fileName).toMatch(
      /^keyword-research-suggestions-kw-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    expect(created.csv).toContain('kw');

    const download = await exportService.download(ownerA, ctx.orgA, created.export.id);
    expect(download.csv).toContain('Keyword,Location,Language');
  });

  it('refuses SERP exports and unknown research ids', async () => {
    const service = makeService(makeProvider([]));
    const ownerA = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const run = await service.runSerp(ownerA, {
      orgId: ctx.orgA,
      keyword: 'kw',
      locationCode: 2840,
      languageCode: 'en',
      device: 'desktop',
      depth: 10,
    });
    const exportService = new KeywordExportService(ctx.researches, ctx.exports, null);
    await expect(exportService.create(ownerA, ctx.orgA, run.research.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(exportService.create(ownerA, ctx.orgA, 'nope')).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('stores large exports in R2 under a tenant-scoped key and downloads them', async () => {
    const bucket = new Map<string, { value: string; contentType?: string | undefined }>();
    const fakeR2 = {
      put: async (
        key: string,
        value: string,
        options?: { httpMetadata?: { contentType?: string } },
      ) => {
        bucket.set(key, { value, contentType: options?.httpMetadata?.contentType });
      },
      get: async (key: string) => {
        const hit = bucket.get(key);
        if (!hit) return null;
        return { key, size: hit.value.length, body: hit.value };
      },
      delete: async (key: string) => void bucket.delete(key),
      list: async () => ({ objects: [] }),
    } as unknown as R2Bucket;

    const rows = Array.from({ length: 1001 }, (_, i) => keywordResult(`kw ${i}`, 1000 - i));
    const service = makeService(makeProvider(rows));
    const ownerA = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const run = await service.runSuggestions(ownerA, {
      orgId: ctx.orgA,
      keyword: 'bulk',
      locationCode: 2840,
      languageCode: 'en',
      limit: 200,
      offset: 0,
      includeSeedKeyword: true,
      includeSerpInfo: false,
    });
    const exportService = new KeywordExportService(
      ctx.researches,
      ctx.exports,
      new R2Storage(fakeR2),
    );
    const created = await exportService.create(ownerA, ctx.orgA, run.research.id);
    expect(created.csv).toBeNull();
    expect(created.export.storageKey).toMatch(new RegExp(`^org/${ctx.orgA}/project/none/exports/`));

    const download = await exportService.download(ownerA, ctx.orgA, created.export.id);
    expect(download.csv).toContain('kw 0');
    expect(bucket.size).toBe(1);
  });

  it('handles empty exports', async () => {
    await ctx.researches.create({
      id: 'res-empty',
      orgId: ctx.orgA,
      projectId: null,
      userId: ctx.userA,
      seedKeyword: 'kw',
      researchType: 'metrics',
      locationCode: 2840,
      locationName: 'United States',
      languageCode: 'en',
    });
    await ctx.researches.complete('res-empty', 0);
    const stored = (await ctx.researches.findByIdInOrg(ctx.orgA, 'res-empty'))!;
    const csv = buildKeywordCsv(stored, []);
    expect(csv.split('\r\n')[0]).toContain('Keyword');
    expect(csv.split('\r\n').filter((l) => l.length > 0)).toHaveLength(1);
  });
});

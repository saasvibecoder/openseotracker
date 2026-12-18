import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { seedTenant } from '../helpers/seed';
import { createDb } from '@/db/client';
import { AuditService } from '@/server/application/audit-service';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { ProjectRepository } from '@/server/infrastructure/db/tenant-repositories';
import { ProjectService } from '@/server/application/project-service';
import { JobService, type JobLogger } from '@/server/application/job-service';
import { JobRepository } from '@/server/infrastructure/db/job-repository';
import { ProviderUsageRepository } from '@/server/infrastructure/db/keyword-research-repository';
import {
  AnalysisRunRepository,
  CompetitorConfigRepository,
  CompetitorDomainRepository,
  CompetitorExportRepository,
  DiscoveryResultRepository,
  DiscoveryRunRepository,
  DomainSnapshotRepository,
  GapRepository,
  KeywordSnapshotRepository,
  OpportunityRepository,
} from '@/server/infrastructure/db/competitor-analysis-repository';
import {
  CompetitorConfigService,
  CompetitorDomainService,
  CompetitorOpportunityService,
  CompetitorRunLauncher,
  CompetitorRunService,
} from '@/server/application/competitor-analysis-service';
import {
  CompetitorExportDownloadService,
  registerCompetitorAnalysisExecutors,
  type CompetitorAnalysisDeps,
} from '@/server/application/competitor-analysis-jobs';
import type {
  CompetitorAnalysisProvider,
  NormalizedCompetitor,
  NormalizedRankedKeyword,
  ProviderError,
} from '@/server/providers/types';
import { ForbiddenError, NotFoundError } from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';

/** Phase 4 integration tests: competitor analysis end-to-end on real schemas. */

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

function makeLogger(): JobLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

interface ProviderCall {
  method: string;
  input: unknown;
}

/** Controllable fake CompetitorAnalysisProvider. */
function makeProvider(options: {
  competitors?: NormalizedCompetitor[];
  keywords?: NormalizedRankedKeyword[];
  overview?: { organicKeywordCount: number | null };
  cost?: number | null;
  failWith?: ProviderError;
  failTimes?: number;
}): CompetitorAnalysisProvider & { calls: ProviderCall[] } {
  const calls: ProviderCall[] = [];
  let served = 0;
  const usage = () =>
    options.cost === null
      ? null
      : {
          endpoint: '/dataforseo_labs/google/competitors_domain/live',
          cost: options.cost ?? 0.01,
          currency: 'USD',
          durationMs: 15,
        };
  const maybeFail = () => {
    if (options.failWith && served < (options.failTimes ?? Number.MAX_SAFE_INTEGER)) {
      served += 1;
      throw options.failWith;
    }
  };
  return {
    name: 'fake',
    calls,
    takeLastUsage: usage,
    async discoverCompetitors(input) {
      calls.push({ method: 'discoverCompetitors', input });
      maybeFail();
      return options.competitors ?? [];
    },
    async getRankedKeywords(input) {
      calls.push({ method: 'getRankedKeywords', input });
      maybeFail();
      return (options.keywords ?? []).slice(input.offset, input.offset + input.limit);
    },
    async getLabsDomainIntersection() {
      calls.push({ method: 'getLabsDomainIntersection', input: null });
      return [];
    },
    async getDomainRankOverview(input) {
      calls.push({ method: 'getDomainRankOverview', input });
      maybeFail();
      return {
        metrics: {
          organicKeywordCount: options.overview?.organicKeywordCount ?? 100,
          organicEstimatedTraffic: 500,
          organicDistribution: null,
          paidKeywordCount: null,
          paidEstimatedTraffic: null,
          paidTrafficCost: null,
        },
        retrievedAt: 1_700_000_000,
      };
    },
    async getHistoricalRankOverview(input) {
      calls.push({ method: 'getHistoricalRankOverview', input });
      return [
        {
          year: 2024,
          month: 6,
          metrics: {
            organicKeywordCount: 90,
            organicEstimatedTraffic: 400,
            organicDistribution: null,
            paidKeywordCount: null,
            paidEstimatedTraffic: null,
            paidTrafficCost: null,
          },
        },
      ];
    },
    async getSerpCompetitors() {
      calls.push({ method: 'getSerpCompetitors', input: null });
      return [];
    },
  };
}

interface Ctx {
  db: DatabaseSync;
  drizzle: ReturnType<typeof createDb>;
  deps: CompetitorAnalysisDeps;
  configs: CompetitorConfigService;
  domains: CompetitorDomainService;
  launcher: CompetitorRunLauncher;
  runs: CompetitorRunService;
  opportunities: CompetitorOpportunityService;
  downloads: CompetitorExportDownloadService;
  jobs: JobService;
  configRepo: CompetitorConfigRepository;
  domainRepo: CompetitorDomainRepository;
  keywordSnapshotRepo: KeywordSnapshotRepository;
  discoveryRunRepo: DiscoveryRunRepository;
  analysisRunRepo: AnalysisRunRepository;
  usageRepo: ProviderUsageRepository;
  orgA: string;
  orgB: string;
  userA: string;
  userB: string;
  projectA: string;
}

function buildDeps(
  drizzle: ReturnType<typeof createDb>,
  provider: CompetitorAnalysisProvider | null,
): CompetitorAnalysisDeps {
  return {
    provider,
    configs: new CompetitorConfigRepository(drizzle),
    domains: new CompetitorDomainRepository(drizzle),
    discoveryRuns: new DiscoveryRunRepository(drizzle),
    discoveryResults: new DiscoveryResultRepository(drizzle),
    domainSnapshots: new DomainSnapshotRepository(drizzle),
    keywordSnapshots: new KeywordSnapshotRepository(drizzle),
    runs: new AnalysisRunRepository(drizzle),
    gaps: new GapRepository(drizzle),
    opportunities: new OpportunityRepository(drizzle),
    exports: new CompetitorExportRepository(drizzle),
    usage: new ProviderUsageRepository(drizzle),
    cache: null,
    storage: null,
  };
}

async function buildCtx(
  provider: CompetitorAnalysisProvider | null = makeProvider({
    competitors: [
      {
        domain: 'competitor-one.com',
        metrics: {
          organicKeywordCount: 500,
          organicEstimatedTraffic: 900,
          organicDistribution: null,
          paidKeywordCount: null,
          paidEstimatedTraffic: null,
          paidTrafficCost: null,
        },
        retrievedAt: 1_700_000_000,
      },
      {
        domain: 'competitor-two.com',
        metrics: null,
        retrievedAt: 1_700_000_000,
      },
    ],
    keywords: Array.from({ length: 5 }, (_, i) => ({
      keyword: `Keyword ${i + 1}`,
      position: i + 1,
      rankingUrl: `https://example.com/${i + 1}`,
      searchVolume: 100 * (i + 1),
      cpc: 0.5,
      competition: 0.3,
      competitionLevel: 'LOW',
      searchIntent: 'informational',
      estimatedTraffic: 10,
      retrievedAt: 1_700_000_000,
    })),
  }),
): Promise<Ctx> {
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
  const deps = buildDeps(drizzle, provider);
  const jobs = new JobService(new JobRepository(drizzle), { send: vi.fn(async () => undefined) });
  registerCompetitorAnalysisExecutors(jobs, deps);

  return {
    db,
    drizzle,
    deps,
    jobs,
    configs: new CompetitorConfigService(deps.configs, projects),
    domains: new CompetitorDomainService(
      deps.configs,
      deps.domains,
      deps.discoveryResults,
      projects,
    ),
    launcher: new CompetitorRunLauncher(
      deps.configs,
      deps.domains,
      deps.runs,
      deps.discoveryRuns,
      deps.exports,
      jobs,
      projects,
    ),
    runs: new CompetitorRunService(
      deps.configs,
      deps.runs,
      deps.discoveryRuns,
      deps.discoveryResults,
      deps.domainSnapshots,
      deps.gaps,
    ),
    opportunities: new CompetitorOpportunityService(deps.configs, deps.opportunities),
    downloads: new CompetitorExportDownloadService(deps),
    configRepo: deps.configs,
    domainRepo: deps.domains,
    keywordSnapshotRepo: deps.keywordSnapshots,
    discoveryRunRepo: deps.discoveryRuns,
    analysisRunRepo: deps.runs,
    usageRepo: deps.usage,
    orgA: a.orgId,
    orgB: b.orgId,
    userA: a.userId,
    userB: b.userId,
    projectA: a.projectId ?? 'proj-a',
  };
}

async function createConfig(ctx: Ctx, overrides: Record<string, unknown> = {}) {
  const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
  return ctx.configs.create(principal, ctx.orgA, {
    orgId: ctx.orgA,
    projectId: ctx.projectA,
    name: 'Main',
    targetDomain: 'example.com',
    locationCode: 2840,
    languageCode: 'en',
    ...overrides,
  } as never);
}

async function runJobs(ctx: Ctx, jobIds: (string | undefined)[]): Promise<number> {
  let executed = 0;
  for (const id of jobIds) {
    if (!id) continue;
    const verdict = await ctx.jobs.handleMessage({ jobId: id }, makeLogger());
    if (verdict.verdict === 'ack') executed += 1;
  }
  return executed;
}

function utcDate(): string {
  return new Date().toISOString().slice(0, 10);
}

async function discoveryJobId(ctx: Ctx, configId: string): Promise<string | undefined> {
  const repo = new JobRepository(ctx.drizzle);
  const job = await repo.findByIdempotencyKey(`competitor-discovery:${configId}:${utcDate()}`);
  return job?.id;
}

async function runKeyedJob(ctx: Ctx, key: string): Promise<number> {
  const repo = new JobRepository(ctx.drizzle);
  const job = await repo.findByIdempotencyKey(key);
  if (!job) return 0;
  return runJobs(ctx, [job.id]);
}

let ctx: Ctx;
beforeEach(async () => {
  ctx = await buildCtx();
});

describe('configuration management', () => {
  it('creates a config with normalized domain and default settings', async () => {
    const config = await createConfig(ctx, { targetDomain: 'https://www.Example.com/path' });
    expect(config.targetDomain).toBe('example.com');
    expect(config.status).toBe('active');
    expect(config.locationName).toBeTruthy();
  });

  it('rejects invalid domains and bad settings', async () => {
    await expect(createConfig(ctx, { targetDomain: 'not a domain' })).rejects.toThrow();
    await expect(createConfig(ctx, { settings: { discoveryLimit: 5000 } })).rejects.toThrow();
  });

  it('denies cross-org reads and viewer mutations', async () => {
    const config = await createConfig(ctx);
    const outsider = makePrincipal(ctx.userB, ctx.orgB, 'owner');
    await expect(ctx.configs.get(outsider, ctx.orgA, config.id)).rejects.toThrow(ForbiddenError);
    const viewer = makePrincipal(ctx.userA, ctx.orgA, 'viewer');
    await expect(ctx.configs.setStatus(viewer, ctx.orgA, config.id, 'paused')).rejects.toThrow(
      ForbiddenError,
    );
  });
});

describe('competitor registry', () => {
  it('adds manual competitors normalized and monitored', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const competitor = await ctx.domains.addManual(principal, ctx.orgA, config.id, {
      domain: 'https://www.Rival.com/',
    });
    expect(competitor.domain).toBe('rival.com');
    expect(competitor.monitoringStatus).toBe('monitored');
    expect(competitor.discoverySource).toBe('manual');
  });

  it('rejects the target domain as its own competitor and duplicates', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await expect(
      ctx.domains.addManual(principal, ctx.orgA, config.id, { domain: 'example.com' }),
    ).rejects.toThrow();
    await ctx.domains.addManual(principal, ctx.orgA, config.id, { domain: 'rival.com' });
    await expect(
      ctx.domains.addManual(principal, ctx.orgA, config.id, { domain: 'rival.com' }),
    ).rejects.toThrow();
  });

  it('removes competitors only within the org', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const competitor = await ctx.domains.addManual(principal, ctx.orgA, config.id, {
      domain: 'rival.com',
    });
    const outsider = makePrincipal(ctx.userB, ctx.orgB, 'owner');
    await expect(ctx.domains.remove(outsider, ctx.orgA, competitor.id)).rejects.toThrow(
      ForbiddenError,
    );
    await ctx.domains.remove(principal, ctx.orgA, competitor.id);
    await expect(ctx.domains.remove(principal, ctx.orgA, competitor.id)).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe('discovery', () => {
  it('runs end-to-end: run rows, candidates persisted, usage recorded, target excluded', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const { run, deduplicated } = await ctx.launcher.startDiscovery(principal, ctx.orgA, config.id);
    expect(deduplicated).toBe(false);

    const executed = await runJobs(ctx, [await discoveryJobId(ctx, config.id)]);
    expect(executed).toBe(1);

    const completedRun = await ctx.analysisRunRepo.findByIdInOrg(ctx.orgA, run.id);
    expect(completedRun?.status).toBe('completed');

    const discoveryRuns = await ctx.discoveryRunRepo.listByConfig(config.id);
    expect(discoveryRuns[0]?.status).toBe('completed');
    const results = await ctx.deps.discoveryResults.listByRun(discoveryRuns[0]!.id);
    const domains = results.map((r) => r.domain);
    expect(domains).toContain('competitor-one.com');
    expect(domains).not.toContain('example.com');

    const usage = await ctx.usageRepo.summary(ctx.orgA, {});
    expect(usage.totalRequests).toBe(1);
    expect(usage.byEndpoint[0]?.endpoint).toContain('competitors_domain');
  });

  it('reviewing a candidate as relevant creates a monitored competitor', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.launcher.startDiscovery(principal, ctx.orgA, config.id);
    await runJobs(ctx, [await discoveryJobId(ctx, config.id)]);

    const discoveryRuns = await ctx.discoveryRunRepo.listByConfig(config.id);
    const results = await ctx.deps.discoveryResults.listByRun(discoveryRuns[0]!.id);
    const candidate = results.find((r) => r.domain === 'competitor-one.com');
    if (!candidate) throw new Error('candidate missing');

    const outcome = await ctx.domains.reviewDiscovery(
      principal,
      ctx.orgA,
      config.id,
      candidate.id,
      'relevant',
    );
    expect(outcome.competitor?.monitoringStatus).toBe('monitored');
    expect(outcome.competitor?.discoverySource).toBe('discovery');

    const monitored = await ctx.domainRepo.listMonitored(config.id);
    expect(monitored.map((c) => c.domain)).toContain('competitor-one.com');

    const dismissed = results.find((r) => r.domain === 'competitor-two.com');
    if (dismissed) {
      const rejected = await ctx.domains.reviewDiscovery(
        principal,
        ctx.orgA,
        config.id,
        dismissed.id,
        'irrelevant',
      );
      expect(rejected.competitor).toBeNull();
      const after = await ctx.domainRepo.listByConfig(config.id);
      expect(after.map((c) => c.domain)).not.toContain('competitor-two.com');
    }
  });

  it('fails the run when the provider is not configured', async () => {
    const fresh = await buildCtx(null);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    const { run } = await fresh.launcher.startDiscovery(principal, fresh.orgA, config.id);
    await runJobs(fresh, [await discoveryJobId(fresh, config.id)]);
    const failed = await fresh.analysisRunRepo.findByIdInOrg(fresh.orgA, run.id);
    expect(failed?.status).toBe('failed');
    expect(failed?.errorCode).toBe('PROVIDER_NOT_CONFIGURED');
  });
});

describe('domain comparison', () => {
  it('persists snapshots for target and monitored competitors and records usage', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.domains.addManual(principal, ctx.orgA, config.id, { domain: 'rival.com' });
    const { run } = await ctx.launcher.startDomainOverview(principal, ctx.orgA, config.id, {
      forceRefresh: false,
    });
    await runKeyedJob(ctx, `competitor-overview:${run.id}`);

    const completed = await ctx.analysisRunRepo.findByIdInOrg(ctx.orgA, run.id);
    expect(completed?.status).toBe('completed');
    const snapshots = await ctx.deps.domainSnapshots.listByConfig(config.id);
    const domains = snapshots.map((s) => s.domain).sort();
    expect(domains).toEqual(['example.com', 'rival.com']);
    expect(snapshots.every((s) => s.sourceType === 'openseotracker')).toBe(true);

    const usage = await ctx.usageRepo.summary(ctx.orgA, {});
    expect(usage.totalRequests).toBe(2);
  });

  it('reuses fresh snapshots within the cache TTL (no repeat provider calls)', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const first = await ctx.launcher.startDomainOverview(principal, ctx.orgA, config.id, {});
    await runKeyedJob(ctx, `competitor-overview:${first.run.id}`);
    const callsAfterFirst = providerCallCount(ctx);

    const second = await ctx.launcher.startDomainOverview(principal, ctx.orgA, config.id, {
      forceRefresh: false,
    });
    await runKeyedJob(ctx, `competitor-overview:${second.run.id}`);
    const callsAfterSecond = providerCallCount(ctx);
    expect(callsAfterSecond).toBe(callsAfterFirst);

    const forced = await ctx.launcher.startDomainOverview(principal, ctx.orgA, config.id, {
      forceRefresh: true,
    });
    await runKeyedJob(ctx, `competitor-overview:${forced.run.id}`);
    expect(providerCallCount(ctx)).toBeGreaterThan(callsAfterSecond);
    const run = await ctx.analysisRunRepo.findByIdInOrg(ctx.orgA, forced.run.id);
    expect(run?.status).toBe('completed');
  });
});

function providerCallCount(ctx: Ctx): number {
  const provider = ctx.deps.provider as unknown as { calls: unknown[] } | null;
  return provider?.calls.length ?? 0;
}

describe('keyword collection and gap analysis', () => {
  it('collects deduplicated keyword snapshots for the target', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const { run } = await ctx.launcher.startKeywordCollection(principal, ctx.orgA, config.id, {});
    await runKeyedJob(ctx, `competitor-keywords:${run.id}`);

    const completed = await ctx.analysisRunRepo.findByIdInOrg(ctx.orgA, run.id);
    expect(completed?.status).toBe('completed');
    const rows = await ctx.keywordSnapshotRepo.listByDomain(config.id, 'example.com');
    expect(rows.length).toBe(5);
    const normalized = new Set(rows.map((r) => r.normalizedKeyword));
    expect(normalized.size).toBe(5);
  });

  it('classifies gaps and creates opportunities from stored snapshots', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const competitor = await ctx.domains.addManual(principal, ctx.orgA, config.id, {
      domain: 'rival.com',
    });
    const base = 1_700_000_100;
    await ctx.keywordSnapshotRepo.createMany([
      {
        id: 'ks-t1',
        orgId: ctx.orgA,
        projectId: ctx.projectA,
        analysisConfigId: config.id,
        competitorDomainId: null,
        domain: 'example.com',
        keywordId: null,
        keyword: 'shared keyword',
        normalizedKeyword: 'shared keyword',
        locationCode: config.locationCode,
        languageCode: config.languageCode,
        organicPosition: 5,
        rankingUrl: null,
        searchVolume: 1200,
        cpc: '1.0',
        competition: 'LOW',
        searchIntent: 'commercial',
        estimatedTraffic: null,
        sourceType: 'openseotracker',
        providerObservedAt: base,
        providerTaskId: null,
      },
      {
        id: 'ks-t2',
        orgId: ctx.orgA,
        projectId: ctx.projectA,
        analysisConfigId: config.id,
        competitorDomainId: null,
        domain: 'example.com',
        keywordId: null,
        keyword: 'target only',
        normalizedKeyword: 'target only',
        locationCode: config.locationCode,
        languageCode: config.languageCode,
        organicPosition: 2,
        rankingUrl: null,
        searchVolume: 300,
        cpc: null,
        competition: null,
        searchIntent: null,
        estimatedTraffic: null,
        sourceType: 'openseotracker',
        providerObservedAt: base,
        providerTaskId: null,
      },
      {
        id: 'ks-c1',
        orgId: ctx.orgA,
        projectId: ctx.projectA,
        analysisConfigId: config.id,
        competitorDomainId: competitor.id,
        domain: 'rival.com',
        keywordId: null,
        keyword: 'shared keyword',
        normalizedKeyword: 'shared keyword',
        locationCode: config.locationCode,
        languageCode: config.languageCode,
        organicPosition: 1,
        rankingUrl: null,
        searchVolume: 1200,
        cpc: '1.0',
        competition: 'LOW',
        searchIntent: 'commercial',
        estimatedTraffic: null,
        sourceType: 'openseotracker',
        providerObservedAt: base,
        providerTaskId: null,
      },
      {
        id: 'ks-c2',
        orgId: ctx.orgA,
        projectId: ctx.projectA,
        analysisConfigId: config.id,
        competitorDomainId: competitor.id,
        domain: 'rival.com',
        keywordId: null,
        keyword: 'Missing Keyword',
        normalizedKeyword: 'missing keyword',
        locationCode: config.locationCode,
        languageCode: config.languageCode,
        organicPosition: 3,
        rankingUrl: null,
        searchVolume: 2000,
        cpc: '2.0',
        competition: 'LOW',
        searchIntent: 'transactional',
        estimatedTraffic: null,
        sourceType: 'openseotracker',
        providerObservedAt: base,
        providerTaskId: null,
      },
    ]);

    const { run } = await ctx.launcher.startKeywordGap(principal, ctx.orgA, config.id, {
      collectMissing: false,
    });
    await runKeyedJob(ctx, `competitor-gap:${run.id}`);

    const completed = await ctx.analysisRunRepo.findByIdInOrg(ctx.orgA, run.id);
    expect(completed?.status).toBe('completed');

    const gaps = await ctx.deps.gaps.listByRun(run.id);
    const categories = Object.fromEntries(
      gaps.map((g) => [g.normalizedKeyword, g.keywordCategory]),
    );
    expect(categories['shared keyword']).toBe('shared');
    expect(categories['target only']).toBe('target_unique');
    expect(categories['missing keyword']).toBe('missing');

    const shared = gaps.find((g) => g.normalizedKeyword === 'shared keyword');
    expect(shared?.positionDifference).toBe(-4);
    expect(shared?.opportunityScore).toBeGreaterThan(0);
    expect(shared?.scoreVersion).toBeTruthy();

    const opportunities = await ctx.opportunities.list(
      makePrincipal(ctx.userA, ctx.orgA, 'viewer'),
      ctx.orgA,
      config.id,
    );
    const missingOpp = opportunities.find((o) => o.keyword.toLowerCase() === 'missing keyword');
    expect(missingOpp).toBeDefined();
    expect(missingOpp?.status).toBe('new');

    await ctx.opportunities.update(principal, ctx.orgA, missingOpp!.id, {
      status: 'saved',
      priority: 10,
      notes: 'worth doing',
    });
    const updated = await ctx.opportunities.list(
      makePrincipal(ctx.userA, ctx.orgA, 'viewer'),
      ctx.orgA,
      config.id,
      { status: 'saved' },
    );
    expect(updated.map((o) => o.id)).toContain(missingOpp!.id);
  });
});

describe('historical metrics', () => {
  it('persists provider-historical snapshots with provenance', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const { run } = await ctx.launcher.startHistorical(principal, ctx.orgA, config.id, {});
    await runKeyedJob(ctx, `competitor-historical:${run.id}`);

    const completed = await ctx.analysisRunRepo.findByIdInOrg(ctx.orgA, run.id);
    expect(completed?.status).toBe('completed');
    const snapshots = await ctx.deps.domainSnapshots.listByConfig(config.id);
    expect(snapshots.length).toBeGreaterThan(0);
    expect(snapshots.every((s) => s.sourceType === 'provider_historical')).toBe(true);
    expect(snapshots[0]?.providerObservedAt).not.toBeNull();
  });
});

describe('exports', () => {
  it('runs an export job and serves the CSV inline for small result sets', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.domains.addManual(principal, ctx.orgA, config.id, { domain: 'rival.com' });
    const comparison = await ctx.launcher.startDomainOverview(principal, ctx.orgA, config.id, {});
    await runKeyedJob(ctx, `competitor-overview:${comparison.run.id}`);
    const { export: record, run } = await ctx.launcher.startExport(principal, ctx.orgA, config.id, {
      exportType: 'domain_comparison',
    });
    await runKeyedJob(ctx, `competitor-export:${record.id}`);

    const exportRun = await ctx.analysisRunRepo.findByIdInOrg(ctx.orgA, run.id);
    expect(exportRun?.status).toBe('completed');
    const download = await ctx.downloads.download(
      makePrincipal(ctx.userA, ctx.orgA, 'viewer'),
      ctx.orgA,
      record.id,
    );
    expect(download.fileName).toContain('competitor-domain_comparison');
    expect(download.csv).toContain('example.com');
    expect(download.csv).toContain('rival.com');
  });

  it('denies cross-org export downloads', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const { export: record } = await ctx.launcher.startExport(principal, ctx.orgA, config.id, {
      exportType: 'opportunities',
    });
    await runKeyedJob(ctx, `competitor-export:${record.id}`);
    const outsider = makePrincipal(ctx.userB, ctx.orgB, 'owner');
    await expect(ctx.downloads.download(outsider, ctx.orgA, record.id)).rejects.toThrow();
  });
});

describe('queue semantics', () => {
  it('does not duplicate usage or runs on duplicate queue delivery', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.launcher.startDiscovery(principal, ctx.orgA, config.id);
    const jobId = await discoveryJobId(ctx, config.id);
    expect(jobId).toBeDefined();

    await ctx.jobs.handleMessage({ jobId: jobId! }, makeLogger());
    const duplicate = await ctx.jobs.handleMessage({ jobId: jobId! }, makeLogger());
    expect(duplicate.verdict).toBe('ack');

    const usage = await ctx.usageRepo.summary(ctx.orgA, {});
    expect(usage.totalRequests).toBe(1);
  });

  it('cannot be made to cross tenant boundaries by a tampered payload', async () => {
    const { job } = await ctx.jobs.createJob({
      type: 'competitor.discovery',
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      payload: {
        configId: 'config-of-another-org',
        analysisRunId: 'run-x',
        discoveryRunId: 'discovery-x',
      },
      idempotencyKey: `tamper-test:${Date.now()}`,
      maxAttempts: 3,
    });
    await ctx.jobs.dispatch(job);
    await ctx.jobs.handleMessage({ jobId: job.id }, makeLogger());
    const usage = await ctx.usageRepo.summary(ctx.orgA, {});
    expect(usage.totalRequests).toBe(0);
    const repo = new JobRepository(ctx.drizzle);
    const after = await repo.findById(job.id);
    expect(['completed', 'failed', 'queued']).toContain(after?.status);
    expect(after?.attempts ?? 0).toBeGreaterThan(0);
  });

  it('retries bounded retriable provider failures then completes', async () => {
    const failing = makeProvider({
      competitors: [],
      failWith: {
        name: 'ProviderError',
        code: 'PROVIDER_TIMEOUT',
        message: 'timed out',
        retriable: true,
      } as unknown as ProviderError,
      failTimes: 2,
    });
    const fresh = await buildCtx(failing);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    const { run } = await fresh.launcher.startDiscovery(principal, fresh.orgA, config.id);
    let pass = 0;
    for (let i = 0; i < 5; i++) {
      pass += await runJobs(fresh, [await discoveryJobId(fresh, config.id)]);
      const current = await fresh.analysisRunRepo.findByIdInOrg(fresh.orgA, run.id);
      if (current?.status === 'completed') break;
    }
    const done = await fresh.analysisRunRepo.findByIdInOrg(fresh.orgA, run.id);
    expect(done?.status).toBe('completed');
    expect(pass).toBeGreaterThanOrEqual(1);
  });
});

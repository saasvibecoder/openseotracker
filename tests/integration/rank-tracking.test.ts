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
import {
  KeywordResearchRepository,
  ProviderUsageRepository,
} from '@/server/infrastructure/db/keyword-research-repository';
import {
  RankAlertRepository,
  RankExportRepository,
  RankScheduleRepository,
  RankSnapshotRepository,
  RankTrackingConfigRepository,
  TrackedCompetitorRepository,
  TrackedKeywordRepository,
} from '@/server/infrastructure/db/rank-tracking-repository';
import {
  CompetitorService,
  RankAlertService,
  RankAnalyticsService,
  RankCheckService,
  RankConfigService,
  RankExportService,
  RankSchedulingService,
  RANK_CHECK_JOB_TYPE,
  TrackedKeywordService,
} from '@/server/application/rank-tracking-service';
import { registerRankCheckExecutor } from '@/server/jobs/executors';
import { NotFoundError, ForbiddenError, ConflictError } from '@/server/domain/errors';
import type {
  KeywordResearchProvider,
  NormalizedSerpResult,
  ProviderError,
  SerpItem,
  SerpResearchInput,
} from '@/server/providers/types';
import type { Principal } from '@/server/domain/principal';

/** Phase 3 integration tests: rank tracking end-to-end on the real schemas. */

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

interface SerpCall {
  input: SerpResearchInput;
}

function serpItem(position: number, domain: string, type = 'organic'): SerpItem {
  return {
    position,
    type,
    title: `Result ${position}`,
    url: `https://${domain}/page-${position}`,
    domain,
    description: 'desc',
    displayedUrl: `${domain}/page-${position}`,
    breadcrumb: null,
    additionalData: null,
  };
}

/** Controllable fake provider (same interface as the Phase 2 adapter). */
function makeProvider(
  responses: NormalizedSerpResult[] | ((input: SerpResearchInput) => NormalizedSerpResult),
  options: { cost?: number | null; failWith?: ProviderError; failTimes?: number } = {},
): KeywordResearchProvider & { calls: SerpCall[] } {
  const calls: SerpCall[] = [];
  let served = 0;
  const byKeyword = typeof responses === 'function' ? responses : null;
  return {
    name: 'fake',
    calls,
    takeLastUsage: () =>
      options.cost === undefined
        ? {
            endpoint: '/serp/google/organic/live/advanced',
            cost: 0.002,
            currency: 'USD',
            durationMs: 42,
          }
        : options.cost === null
          ? null
          : {
              endpoint: '/serp/google/organic/live/advanced',
              cost: options.cost,
              currency: 'USD',
              durationMs: 42,
            },
    async getSuggestions() {
      return [];
    },
    async getMetrics() {
      return [];
    },
    async getSerp(input: SerpResearchInput): Promise<NormalizedSerpResult> {
      calls.push({ input });
      if (options.failWith && served < (options.failTimes ?? Number.MAX_SAFE_INTEGER)) {
        served += 1;
        throw options.failWith;
      }
      const response = byKeyword
        ? byKeyword(input)
        : (responses as NormalizedSerpResult[])[
            Math.min(served, (responses as NormalizedSerpResult[]).length - 1)
          ];
      served += 1;
      return (
        response ?? {
          keyword: input.keyword,
          locationCode: input.locationCode,
          languageCode: input.languageCode,
          device: input.device,
          retrievedAt: 1700000000,
          totalResults: 0,
          providerUpdatedAt: null,
          items: [],
        }
      );
    },
    async validateConnection() {
      return { ok: true, provider: 'fake', errorCode: null, message: 'ok', durationMs: 1 };
    },
  };
}

interface Ctx {
  db: DatabaseSync;
  configs: RankConfigService;
  keywords: TrackedKeywordService;
  check: RankCheckService;
  scheduling: RankSchedulingService;
  analytics: RankAnalyticsService;
  alerts: RankAlertService;
  competitors: CompetitorService;
  exports: RankExportService;
  configRepo: RankTrackingConfigRepository;
  keywordRepo: TrackedKeywordRepository;
  snapshotRepo: RankSnapshotRepository;
  alertRepo: RankAlertRepository;
  scheduleRepo: RankScheduleRepository;
  usageRepo: ProviderUsageRepository;
  jobRepo: JobRepository;
  jobs: JobService;
  projects: ProjectService;
  orgA: string;
  orgB: string;
  userA: string;
  userB: string;
  projectA: string;
}

function buildServices(
  db: DatabaseSync,
  drizzle: ReturnType<typeof createDb>,
  provider: KeywordResearchProvider | null,
) {
  const audit = new AuditService(new AuditEventRepository(drizzle));
  const projects = new ProjectService(new ProjectRepository(drizzle), audit);
  const configRepo = new RankTrackingConfigRepository(drizzle);
  const keywordRepo = new TrackedKeywordRepository(drizzle);
  const snapshotRepo = new RankSnapshotRepository(drizzle);
  const competitorRepo = new TrackedCompetitorRepository(drizzle);
  const alertRepo = new RankAlertRepository(drizzle);
  const scheduleRepo = new RankScheduleRepository(drizzle);
  const exportRepo = new RankExportRepository(drizzle);
  const usageRepo = new ProviderUsageRepository(drizzle);
  const researches = new KeywordResearchRepository(drizzle);
  const check = new RankCheckService(
    provider,
    configRepo,
    keywordRepo,
    snapshotRepo,
    competitorRepo,
    alertRepo,
    usageRepo,
  );
  const jobs = new JobService(new JobRepository(drizzle), { send: vi.fn(async () => undefined) });
  registerRankCheckExecutor(jobs, check);
  return {
    projects,
    configRepo,
    keywordRepo,
    snapshotRepo,
    competitorRepo,
    alertRepo,
    scheduleRepo,
    exportRepo,
    usageRepo,
    jobRepo: new JobRepository(drizzle),
    check,
    jobs,
    configs: new RankConfigService(configRepo, scheduleRepo, projects),
    keywords: new TrackedKeywordService(
      configRepo,
      keywordRepo,
      snapshotRepo,
      researches,
      projects,
    ),
    scheduling: new RankSchedulingService(configRepo, keywordRepo, scheduleRepo, jobs),
    analytics: new RankAnalyticsService(configRepo, keywordRepo, snapshotRepo),
    alerts: new RankAlertService(configRepo, alertRepo),
    competitors: new CompetitorService(configRepo, competitorRepo, snapshotRepo),
    exports: new RankExportService(configRepo, keywordRepo, snapshotRepo, exportRepo, null),
  };
}

async function buildCtx(provider: KeywordResearchProvider | null = makeProvider([])): Promise<Ctx> {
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

  const services = buildServices(db, drizzle, provider);
  return {
    db,
    ...services,
    orgA: a.orgId,
    orgB: b.orgId,
    userA: a.userId,
    userB: b.userId,
    projectA: a.projectId ?? 'proj-a',
  };
}

async function createConfig(ctx: Ctx, overrides: Record<string, unknown> = {}) {
  const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
  return ctx.configs.create(principal, {
    orgId: ctx.orgA,
    projectId: ctx.projectA,
    name: 'Main',
    targetDomain: (overrides.targetDomain as string) ?? 'example.com',
    locationCode: 2840,
    languageCode: 'en',
    deviceType: 'desktop',
    frequency: 'daily',
    observationDepth: 100,
    ...overrides,
  } as never);
}

let ctx: Ctx;
beforeEach(async () => {
  ctx = await buildCtx();
});

describe('configuration management', () => {
  it('creates a config with normalized domain, first-run schedule, and schedule row', async () => {
    const config = await createConfig(ctx, { targetDomain: 'https://www.Example.com/path' });
    expect(config.targetDomain).toBe('example.com');
    expect(config.status).toBe('active');
    expect(config.nextRunAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
    const schedule = await ctx.scheduleRepo.findByConfigId(config.id);
    expect(schedule?.frequency).toBe('daily');
    expect(schedule?.nextRunAt).toBe(config.nextRunAt);
  });

  it('rejects invalid domains and out-of-range depth', async () => {
    await expect(createConfig(ctx, { targetDomain: 'not a domain' })).rejects.toThrow();
    await expect(createConfig(ctx, { observationDepth: 5 })).rejects.toThrow();
  });

  it('pausing a config updates both the config and the schedule', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const paused = await ctx.configs.setStatus(principal, ctx.orgA, config.id, 'paused');
    if (!paused) throw new Error('paused config missing');
    expect(paused.status).toBe('paused');
    const schedule = await ctx.scheduleRepo.findByConfigId(config.id);
    expect(schedule?.status).toBe('paused');
  });

  it('config lookups do not cross organizations', async () => {
    const config = await createConfig(ctx);
    const principalB = makePrincipal(ctx.userB, ctx.orgB, 'owner');
    await expect(ctx.configs.get(principalB, ctx.orgB, config.id)).rejects.toThrow(NotFoundError);
  });
});

describe('tracked keywords', () => {
  it('adds keywords with normalization and skips duplicates', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    const first = await ctx.keywords.add(
      principal,
      ctx.orgA,
      config.id,
      ['Best Running Shoes', 'running shoes sale'],
      [],
    );
    expect(first.inserted.length).toBe(2);
    const second = await ctx.keywords.add(
      principal,
      ctx.orgA,
      config.id,
      ['best running shoes', '  BEST Running Shoes  '],
      [],
    );
    expect(second.inserted.length).toBe(0);
    expect(second.skipped).toBe(1);
  });

  it('import from a research session imports keywords and rejects serp research', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    // Simulate a stored research session with results.
    ctx.db
      .prepare(
        "INSERT INTO keyword_researches (id, org_id, project_id, user_id, seed_keyword, research_type, location_code, location_name, language_code, status, created_at) VALUES ('res-1', ?, ?, ?, 'shoes', 'suggestions', 2840, 'United States', 'en', 'completed', 1700000000)",
      )
      .run(ctx.orgA, ctx.projectA, ctx.userA);
    ctx.db
      .prepare(
        "INSERT INTO keyword_results (id, research_id, org_id, project_id, keyword, location_code, language_code, provider, retrieved_at) VALUES ('kr-1', 'res-1', ?, ?, 'imported keyword', 2840, 'en', 'fake', 1700000000)",
      )
      .run(ctx.orgA, ctx.projectA);
    const result = await ctx.keywords.importFromResearch(
      principal,
      ctx.orgA,
      config.id,
      'res-1',
      50,
    );
    expect(result.inserted.length).toBe(1);
    const rows = await ctx.keywordRepo.listByConfig(ctx.orgA, config.id);
    expect(rows[0]?.sourceResearchId).toBe('res-1');
    // Cross-org research is invisible.
    await expect(
      ctx.keywords.importFromResearch(
        makePrincipal(ctx.userB, ctx.orgB, 'owner'),
        ctx.orgB,
        config.id,
        'res-1',
        50,
      ),
    ).rejects.toThrow(NotFoundError);
  });
});

describe('rank checks', () => {
  it('executes a check: persists snapshot + serp items, records usage, detects position', async () => {
    const provider = makeProvider([
      {
        keyword: 'x',
        locationCode: 2840,
        languageCode: 'en',
        device: 'desktop',
        retrievedAt: 1700000000,
        totalResults: 100,
        providerUpdatedAt: null,
        items: [
          serpItem(1, 'other.com'),
          serpItem(4, 'blog.example.com'),
          serpItem(7, 'example.com'),
        ],
      },
    ]);
    const fresh = await buildCtx(provider);
    const config = await createConfig(fresh, { targetDomain: 'example.com' });
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    await fresh.keywords.add(principal, fresh.orgA, config.id, ['running shoes'], []);
    const rows = await fresh.keywordRepo.listByConfig(fresh.orgA, config.id);

    const outcome = await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: fresh.userA,
    });
    expect(outcome.found).toBe(true);
    expect(outcome.position).toBe(4);
    const snapshotsEarly = await fresh.snapshotRepo.listByKeyword(rows[0]!.id, {});
    expect(snapshotsEarly[0]?.rankingUrl ?? '').toContain('blog.example.com');

    const snapshots = await fresh.snapshotRepo.listByKeyword(rows[0]!.id, {});
    expect(snapshots).toHaveLength(1);
    expect(snapshots[0]?.position).toBe(4);
    const items = await fresh.snapshotRepo.listSerpItems([snapshots[0]!.id]);
    expect(items.get(snapshots[0]!.id)).toHaveLength(3);

    const usage = await fresh.usageRepo.summary(fresh.orgA, {});
    expect(usage.totalRequests).toBe(1);
    expect(usage.successCount).toBe(1);
  });

  it('records not-found as found=false with position=null and stores no fabricated cost when usage missing', async () => {
    const provider = makeProvider(
      [
        {
          keyword: 'x',
          locationCode: 2840,
          languageCode: 'en',
          device: 'desktop',
          retrievedAt: 1700000000,
          totalResults: 0,
          providerUpdatedAt: null,
          items: [],
        },
      ],
      { cost: null },
    );
    const fresh = await buildCtx(provider);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    await fresh.keywords.add(principal, fresh.orgA, config.id, ['invisible keyword'], []);
    const rows = await fresh.keywordRepo.listByConfig(fresh.orgA, config.id);
    const outcome = await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: fresh.userA,
    });
    expect(outcome.found).toBe(false);
    expect(outcome.position).toBeNull();
    const snapshots = await fresh.snapshotRepo.listByKeyword(rows[0]!.id, {});
    expect(snapshots[0]?.found).toBe(false);
    expect(snapshots[0]?.position).toBeNull();
    expect(snapshots[0]?.providerCost).toBeNull();
  });

  it('fails safely when the provider is not configured', async () => {
    const fresh = await buildCtx(null);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    await fresh.keywords.add(principal, fresh.orgA, config.id, ['k'], []);
    const rows = await fresh.keywordRepo.listByConfig(fresh.orgA, config.id);
    await expect(
      fresh.check.execute({
        orgId: fresh.orgA,
        projectId: fresh.projectA,
        configId: config.id,
        keywordId: rows[0]!.id,
        userId: fresh.userA,
      }),
    ).rejects.toThrow(/provider is not configured/i);
  });

  it('evaluates alert rules and deduplicates events via the unique index', async () => {
    const provider = makeProvider([
      {
        keyword: 'x',
        locationCode: 2840,
        languageCode: 'en',
        device: 'desktop',
        retrievedAt: 1700000000,
        totalResults: 10,
        providerUpdatedAt: null,
        items: [
          serpItem(8, 'example.com'),
          serpItem(1, 'competitor.com'),
          serpItem(2, 'competitor.com'),
        ],
      },
      {
        keyword: 'x',
        locationCode: 2840,
        languageCode: 'en',
        device: 'desktop',
        retrievedAt: 1700000001,
        totalResults: 10,
        providerUpdatedAt: null,
        items: [serpItem(1, 'example.com'), serpItem(2, 'competitor.com')],
      },
    ]);
    const fresh = await buildCtx(provider);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    await fresh.keywords.add(principal, fresh.orgA, config.id, ['k'], []);
    const rows = await fresh.keywordRepo.listByConfig(fresh.orgA, config.id);
    await fresh.alerts.createRule(principal, fresh.orgA, {
      trackingConfigId: config.id,
      trackedKeywordId: null,
      alertType: 'position_gained',
      threshold: 3,
    });
    await fresh.alerts.createRule(principal, fresh.orgA, {
      trackingConfigId: config.id,
      trackedKeywordId: null,
      alertType: 'competitor_overtook',
      threshold: null,
    });

    const first = await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: fresh.userA,
    });
    expect(first.position).toBe(8);
    expect(first.alertsCreated).toBe(1);

    const second = await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: fresh.userA,
    });
    expect(second.position).toBe(1);
    expect(second.change).toBe(7);
    expect(second.alertsCreated).toBe(1);

    const events = await fresh.alertRepo.listEventsByConfig(fresh.orgA, config.id, 50);
    expect(events).toHaveLength(2);
    const types = events.map((e) => e.eventType).sort();
    expect(types).toEqual(['competitor_overtook', 'position_gained']);
  });

  it('fires domain_not_found only when the keyword previously ranked', async () => {
    const provider = makeProvider([
      {
        keyword: 'x',
        locationCode: 2840,
        languageCode: 'en',
        device: 'desktop',
        retrievedAt: 1700000000,
        totalResults: 10,
        providerUpdatedAt: null,
        items: [serpItem(5, 'example.com')],
      },
      {
        keyword: 'x',
        locationCode: 2840,
        languageCode: 'en',
        device: 'desktop',
        retrievedAt: 1700000001,
        totalResults: 10,
        providerUpdatedAt: null,
        items: [serpItem(1, 'other.com')],
      },
    ]);
    const fresh = await buildCtx(provider);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    await fresh.keywords.add(principal, fresh.orgA, config.id, ['k'], []);
    const rows = await fresh.keywordRepo.listByConfig(fresh.orgA, config.id);
    await fresh.alerts.createRule(principal, fresh.orgA, {
      trackingConfigId: config.id,
      trackedKeywordId: null,
      alertType: 'domain_not_found',
      threshold: null,
    });
    await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: fresh.userA,
    });
    const second = await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: fresh.userA,
    });
    expect(second.found).toBe(false);
    expect(second.position).toBeNull();
    expect(second.alertsCreated).toBe(1);
  });
});

describe('queue execution and idempotency', () => {
  it('create → dispatch → execute through the queue persists one snapshot; duplicate delivery does not re-execute', async () => {
    const provider = makeProvider([
      {
        keyword: 'x',
        locationCode: 2840,
        languageCode: 'en',
        device: 'desktop',
        retrievedAt: 1700000000,
        totalResults: 5,
        providerUpdatedAt: null,
        items: [serpItem(3, 'example.com')],
      },
    ]);
    const fresh = await buildCtx(provider);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    await fresh.keywords.add(principal, fresh.orgA, config.id, ['k'], []);
    const rows = await fresh.keywordRepo.listByConfig(fresh.orgA, config.id);

    const { job } = await fresh.jobs.createJob({
      type: RANK_CHECK_JOB_TYPE,
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      payload: { configId: config.id, keywordId: rows[0]!.id },
    });
    await fresh.jobs.dispatch(job);
    const verdict = await fresh.jobs.handleMessage({ jobId: job.id }, makeLogger());
    expect(verdict.verdict).toBe('ack');

    const snapshots = await fresh.snapshotRepo.listByKeyword(rows[0]!.id, {});
    expect(snapshots).toHaveLength(1);
    const usage = await fresh.usageRepo.summary(fresh.orgA, {});
    expect(usage.totalRequests).toBe(1);

    const duplicate = await fresh.jobs.handleMessage({ jobId: job.id }, makeLogger());
    expect(duplicate.verdict).toBe('ack');
    expect((await fresh.snapshotRepo.listByKeyword(rows[0]!.id, {})).length).toBe(1);
    expect((await fresh.usageRepo.summary(fresh.orgA, {})).totalRequests).toBe(1);
  });

  it('rejects a tampered payload referencing another organization\u2019s resources', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.keywords.add(principal, ctx.orgA, config.id, ['k'], []);
    const rows = await ctx.keywordRepo.listByConfig(ctx.orgA, config.id);

    const { job } = await ctx.jobs.createJob({
      type: RANK_CHECK_JOB_TYPE,
      orgId: ctx.orgB,
      projectId: null,
      payload: { configId: config.id, keywordId: rows[0]!.id },
    });
    await ctx.jobs.dispatch(job);
    const verdict = await ctx.jobs.handleMessage({ jobId: job.id }, makeLogger());
    expect(verdict.verdict).toBe('retry');
    expect((await ctx.snapshotRepo.listByKeyword(rows[0]!.id, {})).length).toBe(0);
    expect((await ctx.usageRepo.summary(ctx.orgB, {})).totalRequests).toBe(0);
    const stored = await ctx.jobRepo.findById(job.id);
    expect(stored?.attempts).toBeGreaterThan(0);
  });
});

describe('scheduling (cron)', () => {
  it('dispatchDue enqueues one job per active keyword with idempotent keys and advances the schedule', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.keywords.add(principal, ctx.orgA, config.id, ['k1', 'k2'], []);
    await ctx.keywords.add(principal, ctx.orgA, config.id, ['paused-kw'], []);
    const allRows = await ctx.keywordRepo.listByConfig(ctx.orgA, config.id);
    const paused = allRows.find((r) => r.keyword === 'paused-kw');
    if (!paused) throw new Error('paused keyword row missing');
    await ctx.keywordRepo.updateStatus(ctx.orgA, paused.id, 'paused');

    const past = Math.floor(Date.now() / 1000) - 3600;
    await ctx.scheduleRepo.upsert({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      trackingConfigId: config.id,
      frequency: 'daily',
      nextRunAt: past,
    });

    const first = await ctx.scheduling.dispatchDue(Math.floor(Date.now() / 1000));
    expect(first.dispatched).toBe(2);
    const schedule = await ctx.scheduleRepo.findByConfigId(config.id);
    expect(schedule!.nextRunAt).toBeGreaterThan(past + 3600);

    const second = await ctx.scheduling.dispatchDue(Math.floor(Date.now() / 1000));
    expect(second.dispatched).toBe(0);
  });

  it('skips paused configurations', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.keywords.add(principal, ctx.orgA, config.id, ['k'], []);
    await ctx.configs.setStatus(principal, ctx.orgA, config.id, 'paused');
    await ctx.scheduleRepo.upsert({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      trackingConfigId: config.id,
      frequency: 'daily',
      nextRunAt: Math.floor(Date.now() / 1000) - 60,
    });
    const result = await ctx.scheduling.dispatchDue(Math.floor(Date.now() / 1000));
    expect(result.dispatched).toBe(0);
  });
});

describe('competitors', () => {
  it('adds competitors, rejects the target domain and duplicates, compares positions from stored SERP items', async () => {
    const provider = makeProvider([
      {
        keyword: 'x',
        locationCode: 2840,
        languageCode: 'en',
        device: 'desktop',
        retrievedAt: 1700000000,
        totalResults: 10,
        providerUpdatedAt: null,
        items: [
          serpItem(1, 'competitor.com'),
          serpItem(4, 'example.com'),
          serpItem(6, 'competitor.com'),
        ],
      },
    ]);
    const fresh = await buildCtx(provider);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');

    await expect(
      fresh.competitors.add(principal, fresh.orgA, config.id, 'https://www.example.com', null),
    ).rejects.toThrow(ConflictError);
    const competitor = await fresh.competitors.add(
      principal,
      fresh.orgA,
      config.id,
      'Competitor.com',
      'Competitor Inc',
    );
    expect(competitor.domain).toBe('competitor.com');
    await expect(
      fresh.competitors.add(principal, fresh.orgA, config.id, 'competitor.com', null),
    ).rejects.toThrow(ConflictError);

    await fresh.keywords.add(principal, fresh.orgA, config.id, ['k'], []);
    const rows = await fresh.keywordRepo.listByConfig(fresh.orgA, config.id);
    await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: fresh.userA,
    });

    const list = await fresh.competitors.list(principal, fresh.orgA, config.id);
    expect(list).toHaveLength(1);
    expect(list[0]?.competitorPosition).toBe(1);
    expect(list[0]?.targetPosition).toBe(4);
    expect(list[0]?.sharedKeywords).toBe(1);
    expect(list[0]?.outranksTarget).toBe(1);
  });
});

describe('exports', () => {
  it('generates formula-safe CSV with correct headers and escapes commas/quotes', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.keywords.add(
      principal,
      ctx.orgA,
      config.id,
      ['safe keyword', '=cmd|"calc"', 'has,comma'],
      [],
    );
    const result = await ctx.exports.create(principal, ctx.orgA, config.id);
    expect(result.csv).not.toBeNull();
    const lines = result.csv!.trim().split('\r\n');
    expect(lines[0]).toBe(
      'Keyword,Position,Previous Position,Found,Ranking URL,Location,Language,Device,Last Checked',
    );
    const csv = result.csv!;
    expect(csv).toContain(`"'=cmd|""calc"""`);
    expect(csv).toContain('"has,comma"');
    expect(csv).toContain('never');
  });

  it('regenerates downloads from persisted data without provider calls and is org-scoped', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.keywords.add(principal, ctx.orgA, config.id, ['k'], []);
    const { export: record } = await ctx.exports.create(principal, ctx.orgA, config.id);
    const download = await ctx.exports.download(principal, ctx.orgA, record.id);
    expect(download.csv).toContain('k');
    expect(download.fileName).toContain('rank-tracking');

    const principalB = makePrincipal(ctx.userB, ctx.orgB, 'owner');
    await expect(ctx.exports.get(principalB, ctx.orgB, record.id)).rejects.toThrow(NotFoundError);
    await expect(ctx.exports.download(principalB, ctx.orgB, record.id)).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe('analytics and usage', () => {
  it('overview excludes not-found from the average and counts them separately', async () => {
    const provider = makeProvider((input) => ({
      keyword: input.keyword,
      locationCode: 2840,
      languageCode: 'en',
      device: 'desktop',
      retrievedAt: 1700000000,
      totalResults: 10,
      providerUpdatedAt: null,
      items: input.keyword === 'k1' ? [serpItem(2, 'example.com'), serpItem(4, 'example.com')] : [],
    }));
    const fresh = await buildCtx(provider);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    await fresh.keywords.add(principal, fresh.orgA, config.id, ['k1', 'gone'], []);
    const rows = await fresh.keywordRepo.listByConfig(fresh.orgA, config.id);
    await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: fresh.userA,
    });
    await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[1]!.id,
      userId: fresh.userA,
    });

    const overview = await fresh.analytics.overview(principal, fresh.orgA, config.id, {});
    expect(overview.totalKeywords).toBe(2);
    expect(overview.keywordsWithPosition).toBe(1);
    expect(overview.averagePosition).toBe(2);
    expect(overview.notFound).toEqual(['gone']);
    expect(overview.top3).toBe(1);

    const history = await fresh.analytics.history(principal, fresh.orgA, config.id, {});
    expect(history.observationCount).toBe(2);
    expect(history.positionPoints).toHaveLength(1);
    expect(history.notFoundCount).toBe(1);
  });

  it('usage events are org-scoped and missing provider costs are not invented', async () => {
    const provider = makeProvider(
      [
        {
          keyword: 'x',
          locationCode: 2840,
          languageCode: 'en',
          device: 'desktop',
          retrievedAt: 1700000000,
          totalResults: 3,
          providerUpdatedAt: null,
          items: [serpItem(1, 'example.com')],
        },
      ],
      { cost: null },
    );
    const fresh = await buildCtx(provider);
    const config = await createConfig(fresh);
    const principal = makePrincipal(fresh.userA, fresh.orgA, 'owner');
    await fresh.keywords.add(principal, fresh.orgA, config.id, ['k'], []);
    const rows = await fresh.keywordRepo.listByConfig(fresh.orgA, config.id);
    await fresh.check.execute({
      orgId: fresh.orgA,
      projectId: fresh.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: fresh.userA,
    });
    const summary = await fresh.usageRepo.summary(fresh.orgA, {});
    expect(summary.totalRequests).toBe(1);
    expect(summary.totalCost).toBeNull();
    const other = await fresh.usageRepo.summary(fresh.orgB, {});
    expect(other.totalRequests).toBe(0);
  });
});

describe('tenant isolation', () => {
  it('viewer can read but not mutate; non-members are forbidden', async () => {
    await createConfig(ctx);
    const viewer = makePrincipal(ctx.userA, ctx.orgA, 'viewer');
    await expect(ctx.configs.list(viewer, ctx.orgA)).resolves.toBeDefined();
    await expect(
      ctx.configs.create(viewer, {
        orgId: ctx.orgA,
        projectId: ctx.projectA,
        name: 'X',
        targetDomain: 'example.org',
        locationCode: 2840,
        languageCode: 'en',
        deviceType: 'desktop',
        frequency: 'daily',
        observationDepth: 100,
      }),
    ).rejects.toThrow(ForbiddenError);
    await expect(
      ctx.configs.list(makePrincipal(ctx.userB, ctx.orgB, 'owner'), ctx.orgA),
    ).rejects.toThrow(ForbiddenError);
  });

  it('keyword, snapshot, alert, and usage data are invisible across organizations', async () => {
    const config = await createConfig(ctx);
    const principal = makePrincipal(ctx.userA, ctx.orgA, 'owner');
    await ctx.keywords.add(principal, ctx.orgA, config.id, ['secret keyword'], []);
    const rows = await ctx.keywordRepo.listByConfig(ctx.orgA, config.id);
    await ctx.check.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId: config.id,
      keywordId: rows[0]!.id,
      userId: ctx.userA,
    });

    const principalB = makePrincipal(ctx.userB, ctx.orgB, 'owner');
    await expect(ctx.keywords.history(principalB, ctx.orgB, rows[0]!.id, {})).rejects.toThrow(
      NotFoundError,
    );
    await expect(ctx.configs.get(principalB, ctx.orgB, config.id)).rejects.toThrow(NotFoundError);
    await expect(ctx.alerts.listEvents(principalB, ctx.orgB, config.id, 10)).rejects.toThrow(
      NotFoundError,
    );
    const usageB = await ctx.usageRepo.summary(ctx.orgB, {});
    expect(usageB.totalRequests).toBe(0);
  });
});

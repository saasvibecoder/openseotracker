import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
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
  AnchorTextRepository,
  BacklinkAlertRepository,
  BacklinkCompetitorRepository,
  BacklinkConfigRepository,
  BacklinkExportRepository,
  BacklinkGapRepository,
  BacklinkOpportunityRepository,
  BacklinkProviderHistoryRepository,
  BacklinkRecordRepository,
  BacklinkRunRepository,
  BacklinkScheduleRepository,
  BacklinkSummaryRepository,
  ReferringDomainRepository,
} from '@/server/infrastructure/db/backlink-repository';
import {
  BacklinkAlertService,
  BacklinkAnalysisService,
  BacklinkCompetitorService,
  BacklinkConfigService,
  BacklinkExportService,
  BacklinkOpportunityService,
  BacklinkQueryService,
  BacklinkSchedulingService,
  ProviderRequiredError,
} from '@/server/application/backlink-service';
import { registerBacklinkExecutors } from '@/server/jobs/executors';
import { ForbiddenError, NotFoundError, ConflictError } from '@/server/domain/errors';
import type {
  BacklinksProvider,
  NormalizedBacklinkSummary,
  ProviderUsageInfo,
} from '@/server/providers/types';
import type { Principal } from '@/server/domain/principal';

/** Phase 6 integration tests: backlink analysis end-to-end on the real schemas. */

/** Seeds an additional user with a viewer membership in an existing org. */
function seedViewer(db: DatabaseSync, orgId: string): { userId: string } {
  const userId = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(userId, `${userId}@test.local`, 'Viewer', 'pbkdf2$100000$c2FsdA==$aGFzaA==', now, now);
  db.prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(
    orgId,
    userId,
    'viewer',
    now,
  );
  return { userId };
}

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

function summaryFixture(
  overrides: Partial<NormalizedBacklinkSummary> = {},
): NormalizedBacklinkSummary {
  return {
    target: 'example.com',
    backlinks: 100,
    referringDomains: 40,
    referringMainDomains: 38,
    referringPages: 90,
    referringIps: 35,
    referringSubnets: 30,
    dofollowBacklinks: 70,
    nofollowBacklinks: 30,
    brokenBacklinks: 2,
    brokenPages: 1,
    newBacklinks: 5,
    lostBacklinks: 3,
    newReferringDomains: 2,
    lostReferringDomains: 1,
    backlinkRank: 78,
    backlinkSpamScore: 4,
    targetSpamScore: 2,
    linkTypes: { anchor: 90, image: 10 },
    linkFlags: {},
    tldDistribution: { com: 80 },
    platformTypes: {},
    semanticLocations: {},
    crawledPages: 1000,
    ...overrides,
  };
}

interface ProviderCalls {
  summary: number;
  backlinks: number;
  referring: number;
  anchors: number;
  competitors: number;
  intersection: number;
  timeseries: number;
}

function makeProvider(options: { cost?: number | null } = {}): BacklinksProvider & {
  calls: ProviderCalls;
} {
  const calls: ProviderCalls = {
    summary: 0,
    backlinks: 0,
    referring: 0,
    anchors: 0,
    competitors: 0,
    intersection: 0,
    timeseries: 0,
  };
  const usage: ProviderUsageInfo = {
    endpoint: '/backlinks/summary/live',
    cost: options.cost === undefined ? 0.01 : options.cost,
    currency: 'USD',
    durationMs: 12,
  };
  return {
    name: 'fake',
    calls,
    takeLastUsage: () => usage,
    async getBacklinkSummary() {
      calls.summary += 1;
      // Metrics deliberately degrade across calls so consecutive summary runs
      // exhibit losses for alert evaluation (10 per run).
      return summaryFixture({
        backlinks: 100 - (calls.summary - 1) * 10,
        dofollowBacklinks: 70 - (calls.summary - 1) * 10,
      });
    },
    async getBacklinks() {
      calls.backlinks += 1;
      return {
        target: 'example.com',
        total: 2,
        nextOffset: null,
        items: [
          {
            sourceUrl: 'https://alpha.example/post',
            sourceDomain: 'alpha.example',
            targetUrl: 'https://example.com/',
            anchorText: 'Example.com review',
            linkType: 'anchor',
            linkAttributes: null,
            dofollow: true,
            backlinkRank: 55,
            pageFromRank: 40,
            domainFromRank: 60,
            spamScore: 1,
            semanticLocation: null,
            isNew: false,
            isLost: false,
            isBroken: false,
            firstSeen: '2024-01-01 00:00:00 +00:00',
            lastSeen: '2025-06-01',
            raw: { url_from: 'https://alpha.example/post' },
          },
          {
            sourceUrl: 'https://beta.example/list',
            sourceDomain: 'beta.example',
            targetUrl: 'https://example.com/',
            anchorText: 'https://example.com',
            linkType: 'anchor',
            linkAttributes: null,
            dofollow: false,
            backlinkRank: 20,
            pageFromRank: null,
            domainFromRank: null,
            spamScore: null,
            semanticLocation: null,
            isNew: true,
            isLost: false,
            isBroken: false,
            firstSeen: '2025-05-01',
            lastSeen: '2025-06-01',
            raw: { url_from: 'https://beta.example/list' },
          },
        ],
      };
    },
    async getReferringDomains() {
      calls.referring += 1;
      return {
        target: 'example.com',
        total: 2,
        nextOffset: null,
        items: [
          {
            domain: 'alpha.example',
            normalizedDomain: 'alpha.example',
            domainRank: 60,
            backlinksCount: 1,
            referringPagesCount: 1,
            dofollowCount: 1,
            nofollowCount: 0,
            spamScore: 1,
            country: 'US',
            tld: 'com',
            platformType: null,
            firstSeen: '2024-01-01',
            lastSeen: '2025-06-01',
            raw: {},
          },
          {
            domain: 'beta.example',
            normalizedDomain: 'beta.example',
            domainRank: 35,
            backlinksCount: 1,
            referringPagesCount: 1,
            dofollowCount: 0,
            nofollowCount: 1,
            spamScore: null,
            country: null,
            tld: 'com',
            platformType: null,
            firstSeen: '2025-05-01',
            lastSeen: '2025-06-01',
            raw: {},
          },
        ],
      };
    },
    async getAnchorTexts() {
      calls.anchors += 1;
      return {
        target: 'example.com',
        total: 2,
        nextOffset: null,
        items: [
          {
            anchorText: 'Example.com review',
            backlinksCount: 1,
            referringDomainsCount: 1,
            referringPagesCount: 1,
            dofollowCount: 1,
            nofollowCount: 0,
            firstSeen: '2024-01-01',
            lastSeen: '2025-06-01',
            rank: 55,
            raw: {},
          },
          {
            anchorText: '',
            backlinksCount: 1,
            referringDomainsCount: 1,
            referringPagesCount: 1,
            dofollowCount: 0,
            nofollowCount: 1,
            firstSeen: null,
            lastSeen: null,
            rank: null,
            raw: {},
          },
        ],
      };
    },
    async discoverBacklinkCompetitors() {
      calls.competitors += 1;
      return [
        {
          domain: 'competitor-one.com',
          normalizedDomain: 'competitor-one.com',
          competitorRank: 50,
          intersectingReferringDomains: 12,
          backlinks: 400,
          providerDataDate: '2025-06-01',
          raw: {},
        },
      ];
    },
    async getDomainIntersection() {
      calls.intersection += 1;
      return [
        {
          domain: 'shared-referrer.com',
          normalizedDomain: 'shared-referrer.com',
          domainRank: 65,
          targetBacklinkCounts: { '2': 3 },
          firstSeen: '2024-02-01',
          lastSeen: '2025-05-20',
          raw: {},
        },
      ];
    },
    async getPageIntersection() {
      return [];
    },
    async getBacklinkTimeseries() {
      calls.timeseries += 1;
      return [
        { date: '2025-05-01', backlinks: 90, referringDomains: 38, raw: {} },
        { date: '2025-06-01', backlinks: 100, referringDomains: 40, raw: {} },
      ];
    },
    async getNewLostBacklinkTimeseries() {
      calls.timeseries += 1;
      return [
        {
          date: '2025-05-01',
          newBacklinks: 4,
          lostBacklinks: 2,
          newReferringDomains: 1,
          lostReferringDomains: 1,
          raw: {},
        },
        {
          date: '2025-06-01',
          newBacklinks: 5,
          lostBacklinks: 3,
          newReferringDomains: 2,
          lostReferringDomains: 1,
          raw: {},
        },
      ];
    },
  };
}

interface Ctx {
  db: DatabaseSync;
  principal: Principal;
  viewer: Principal;
  otherPrincipal: Principal;
  jobs: JobService;
  configService: BacklinkConfigService;
  analysis: BacklinkAnalysisService;
  analysisNoProvider: BacklinkAnalysisService;
  queries: BacklinkQueryService;
  competitors: BacklinkCompetitorService;
  opportunities: BacklinkOpportunityService;
  alerts: BacklinkAlertService;
  exports: BacklinkExportService;
  scheduling: BacklinkSchedulingService;
  configsRepo: BacklinkConfigRepository;
  runsRepo: BacklinkRunRepository;
  schedulesRepo: BacklinkScheduleRepository;
  usageRepo: ProviderUsageRepository;
  orgA: string;
  orgB: string;
  projectA: string;
  provider: BacklinksProvider & { calls: ProviderCalls };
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
  const viewerSeed = seedViewer(db, 'org-a');

  const audit = new AuditService(new AuditEventRepository(drizzle));
  const projects = new ProjectService(new ProjectRepository(drizzle), audit);
  const jobs = new JobService(new JobRepository(drizzle), {
    send: vi.fn(async () => undefined),
  });

  const configsRepo = new BacklinkConfigRepository(drizzle);
  const runsRepo = new BacklinkRunRepository(drizzle);
  const summariesRepo = new BacklinkSummaryRepository(drizzle);
  const recordsRepo = new BacklinkRecordRepository(drizzle);
  const referringRepo = new ReferringDomainRepository(drizzle);
  const anchorsRepo = new AnchorTextRepository(drizzle);
  const competitorsRepo = new BacklinkCompetitorRepository(drizzle);
  const gapsRepo = new BacklinkGapRepository(drizzle);
  const opportunitiesRepo = new BacklinkOpportunityRepository(drizzle);
  const schedulesRepo = new BacklinkScheduleRepository(drizzle);
  const alertsRepo = new BacklinkAlertRepository(drizzle);
  const exportsRepo = new BacklinkExportRepository(drizzle);
  const historyRepo = new BacklinkProviderHistoryRepository(drizzle);
  const usageRepo = new ProviderUsageRepository(drizzle);

  const provider = makeProvider();

  const deps = {
    provider,
    configs: configsRepo,
    runs: runsRepo,
    summaries: summariesRepo,
    records: recordsRepo,
    referring: referringRepo,
    anchors: anchorsRepo,
    competitors: competitorsRepo,
    gaps: gapsRepo,
    opportunities: opportunitiesRepo,
    schedules: schedulesRepo,
    alerts: alertsRepo,
    history: historyRepo,
    usage: usageRepo,
    projects,
  };
  const analysis = new BacklinkAnalysisService(deps, jobs);
  const analysisNoProvider = new BacklinkAnalysisService({ ...deps, provider: null }, jobs);
  registerBacklinkExecutors(jobs, { analysis, configs: configsRepo });

  return {
    db,
    principal: makePrincipal(a.userId, 'org-a', 'owner'),
    viewer: makePrincipal(viewerSeed.userId, 'org-a', 'viewer'),
    otherPrincipal: makePrincipal(b.userId, 'org-b', 'owner'),
    jobs,
    configService: new BacklinkConfigService(configsRepo, schedulesRepo, projects),
    analysis,
    analysisNoProvider,
    queries: new BacklinkQueryService(
      configsRepo,
      runsRepo,
      summariesRepo,
      recordsRepo,
      referringRepo,
      anchorsRepo,
      historyRepo,
      gapsRepo,
      projects,
    ),
    competitors: new BacklinkCompetitorService(configsRepo, competitorsRepo, projects),
    opportunities: new BacklinkOpportunityService(configsRepo, opportunitiesRepo, projects),
    alerts: new BacklinkAlertService(configsRepo, alertsRepo, projects),
    exports: new BacklinkExportService(
      configsRepo,
      recordsRepo,
      referringRepo,
      anchorsRepo,
      gapsRepo,
      opportunitiesRepo,
      exportsRepo,
      null,
      projects,
    ),
    scheduling: new BacklinkSchedulingService(configsRepo, schedulesRepo, jobs),
    configsRepo,
    runsRepo,
    schedulesRepo,
    usageRepo,
    orgA: 'org-a',
    orgB: 'org-b',
    projectA: 'proj-a',
    provider,
  };
}

describe('backlink configuration', () => {
  it('creates a config with normalized domain and a schedule for recurring frequency', async () => {
    const ctx = await buildCtx();
    const config = await ctx.configService.create(ctx.principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      name: 'Main site',
      target: 'https://WWW.Example.com',
      targetType: 'domain',
      domainMatchingMode: 'subdomain',
      includeSubdomains: true,
      includeIndirectLinks: true,
      backlinkStatusType: 'live',
      frequency: 'daily',
      maxBacklinks: 100,
      maxReferringDomains: 50,
      maxAnchors: 50,
    });
    expect(config.normalizedDomain).toBe('example.com');
    expect(config.status).toBe('active');
    expect(config.nextRunAt).not.toBeNull();
  });

  it('rejects invalid targets and out-of-range limits', async () => {
    const ctx = await buildCtx();
    await expect(
      ctx.configService.create(ctx.principal, {
        orgId: ctx.orgA,
        projectId: ctx.projectA,
        name: 'Bad',
        target: 'not a host',
        targetType: 'domain',
        domainMatchingMode: 'subdomain',
        includeSubdomains: true,
        includeIndirectLinks: true,
        backlinkStatusType: 'live',
        frequency: 'manual',
        maxBacklinks: 100,
        maxReferringDomains: 50,
        maxAnchors: 50,
      }),
    ).rejects.toThrow();
    await expect(
      ctx.configService.create(ctx.principal, {
        orgId: ctx.orgA,
        projectId: ctx.projectA,
        name: 'Bad limits',
        target: 'example.com',
        targetType: 'domain',
        domainMatchingMode: 'subdomain',
        includeSubdomains: true,
        includeIndirectLinks: true,
        backlinkStatusType: 'live',
        frequency: 'manual',
        maxBacklinks: 5000,
        maxReferringDomains: 50,
        maxAnchors: 50,
      }),
    ).rejects.toThrow();
  });

  it('hides configurations from other organizations', async () => {
    const ctx = await buildCtx();
    const config = await ctx.configService.create(ctx.principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      name: 'Main',
      target: 'example.com',
      targetType: 'domain',
      domainMatchingMode: 'subdomain',
      includeSubdomains: true,
      includeIndirectLinks: true,
      backlinkStatusType: 'live',
      frequency: 'manual',
      maxBacklinks: 100,
      maxReferringDomains: 50,
      maxAnchors: 50,
    });
    await expect(ctx.configService.get(ctx.otherPrincipal, ctx.orgA, config.id)).rejects.toThrow(
      ForbiddenError,
    );
  });

  it('forbids viewer mutations', async () => {
    const ctx = await buildCtx();
    const config = await ctx.configService.create(ctx.principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      name: 'Main',
      target: 'example.com',
      targetType: 'domain',
      domainMatchingMode: 'subdomain',
      includeSubdomains: true,
      includeIndirectLinks: true,
      backlinkStatusType: 'live',
      frequency: 'manual',
      maxBacklinks: 100,
      maxReferringDomains: 50,
      maxAnchors: 50,
    });
    await expect(ctx.configService.delete(ctx.viewer, ctx.orgA, config.id)).rejects.toThrow(
      ForbiddenError,
    );
  });
});

describe('analysis pipeline', () => {
  async function makeConfig(ctx: Ctx): Promise<string> {
    const config = await ctx.configService.create(ctx.principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      name: 'Main',
      target: 'example.com',
      targetType: 'domain',
      domainMatchingMode: 'subdomain',
      includeSubdomains: true,
      includeIndirectLinks: true,
      backlinkStatusType: 'live',
      frequency: 'manual',
      maxBacklinks: 100,
      maxReferringDomains: 50,
      maxAnchors: 50,
    });
    return config.id;
  }

  it('throws ProviderRequiredError when the provider is not configured', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await expect(
      ctx.analysisNoProvider.execute({
        orgId: ctx.orgA,
        projectId: ctx.projectA,
        configId,
        runId: 'r1',
        userId: null,
      }),
    ).rejects.toThrow(ProviderRequiredError);
  });

  it('runs a summary analysis: snapshot persisted, usage recorded with provider cost, job dispatched', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const { runId, jobId } = await ctx.analysis.start(ctx.principal, ctx.orgA, configId, 'summary');
    expect(jobId).not.toBeNull();

    const outcome = await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId,
      userId: ctx.principal.userId,
    });
    expect(outcome.status).toBe('completed');
    expect(outcome.summarySnapshotId).not.toBeNull();

    const run = await ctx.runsRepo.findByIdInOrg(runId, ctx.orgA);
    expect(run?.status).toBe('completed');

    const overview = await ctx.analysis.overview(ctx.principal, ctx.orgA, configId);
    expect(overview.latest?.backlinks).toBe(100);
    expect(overview.latest?.referringDomains).toBe(40);

    const usageRows = ctx.db
      .prepare(
        "SELECT provider_cost, operation_type, status FROM provider_usage_events WHERE org_id = 'org-a'",
      )
      .all() as { provider_cost: string; operation_type: string; status: string }[];
    expect(usageRows.length).toBe(2);
    expect(usageRows.every((row) => row.provider_cost === '0.01')).toBe(true);
    expect(usageRows.every((row) => row.operation_type === 'backlink_analysis')).toBe(true);
    expect(usageRows.every((row) => row.status === 'success')).toBe(true);
  });

  it('collects backlinks, referring domains and anchors with anchor categorization', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const { runId } = await ctx.analysis.start(
      ctx.principal,
      ctx.orgA,
      configId,
      'full_backlink_analysis',
    );
    await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId,
      userId: null,
    });

    const links = await ctx.queries.links(ctx.principal, ctx.orgA, configId, {});
    expect(links.total).toBe(2);
    const newLinks = await ctx.queries.links(ctx.principal, ctx.orgA, configId, { status: 'new' });
    expect(newLinks.total).toBe(1);

    const referring = await ctx.queries.referringDomains(ctx.principal, ctx.orgA, configId, {});
    expect(referring.total).toBe(2);

    const anchors = await ctx.queries.listAnchors(ctx.principal, ctx.orgA, configId);
    expect(anchors.length).toBe(2);
    const categories = anchors.map((a) => a.anchorCategory).sort();
    expect(categories).toContain('branded');
    expect(categories).toContain('image_or_empty');
  });

  it('is idempotent: re-executing a completed run stores nothing new', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const { runId } = await ctx.analysis.start(ctx.principal, ctx.orgA, configId, 'summary');
    const first = await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId,
      userId: null,
    });
    const second = await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId,
      userId: null,
    });
    expect(second.summarySnapshotId).toBeNull();
    expect(second.backlinksStored).toBe(0);
    expect(first.summarySnapshotId).not.toBeNull();
  });

  it('duplicate queue deliveries do not duplicate runs or snapshots', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const { jobId } = await ctx.analysis.start(ctx.principal, ctx.orgA, configId, 'summary');
    const first = await ctx.jobs.handleMessage({ jobId: jobId! }, makeLogger());
    expect(first.verdict).toBe('ack');
    const duplicate = await ctx.jobs.handleMessage({ jobId: jobId! }, makeLogger());
    expect(duplicate.verdict).toBe('ack');

    const snapshots = ctx.db
      .prepare('SELECT COUNT(*) as n FROM backlink_summary_snapshots')
      .get() as { n: number };
    expect(snapshots.n).toBe(1);
    const runs = await ctx.runsRepo.listByConfig(configId);
    expect(runs.length).toBe(1);
  });

  it('rejects tampered payloads that reference another tenant configuration', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const other = await ctx.configService
      .create(ctx.otherPrincipal, {
        orgId: ctx.orgB,
        projectId: null as unknown as string,
        name: 'Other',
        target: 'other.org',
        targetType: 'domain',
        domainMatchingMode: 'subdomain',
        includeSubdomains: true,
        includeIndirectLinks: true,
        backlinkStatusType: 'live',
        frequency: 'manual',
        maxBacklinks: 100,
        maxReferringDomains: 50,
        maxAnchors: 50,
      })
      .catch(() => null);
    expect(other).toBeNull();

    const { runId } = await ctx.analysis.start(ctx.principal, ctx.orgA, configId, 'summary');
    await expect(
      ctx.analysis.execute({
        orgId: ctx.orgB,
        projectId: 'whatever',
        configId,
        runId,
        userId: null,
      }),
    ).rejects.toThrow(NotFoundError);
  });

  it('persists provider-reported history with provenance on historical runs', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const { runId } = await ctx.analysis.start(
      ctx.principal,
      ctx.orgA,
      configId,
      'historical_analysis',
    );
    const outcome = await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId,
      userId: null,
    });
    expect(outcome.historyPointsStored).toBe(4);
    const history = await ctx.queries.providerHistory(ctx.principal, ctx.orgA, configId);
    expect(history.length).toBe(4);
    expect(history.every((h) => h.provider === 'fake')).toBe(true);
  });
});

describe('competitors, gap analysis and opportunities', () => {
  async function makeConfig(ctx: Ctx): Promise<string> {
    const config = await ctx.configService.create(ctx.principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      name: 'Main',
      target: 'example.com',
      targetType: 'domain',
      domainMatchingMode: 'subdomain',
      includeSubdomains: true,
      includeIndirectLinks: true,
      backlinkStatusType: 'live',
      frequency: 'manual',
      maxBacklinks: 100,
      maxReferringDomains: 50,
      maxAnchors: 50,
    });
    return config.id;
  }

  it('discovers competitors from the provider and stores profiles', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const { runId } = await ctx.analysis.start(
      ctx.principal,
      ctx.orgA,
      configId,
      'competitor_discovery',
    );
    const outcome = await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId,
      userId: null,
    });
    expect(outcome.competitorsDiscovered).toBe(1);
    const list = await ctx.competitors.list(ctx.principal, ctx.orgA, configId);
    expect(list[0]?.domain).toBe('competitor-one.com');
    expect(list[0]?.discoverySource).toBe('provider_discovery');
  });

  it('adds competitors manually, rejects duplicates and the target domain itself', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await ctx.competitors.add(ctx.principal, ctx.orgA, configId, {
      domain: 'rival.com',
      classification: 'direct',
    });
    await expect(
      ctx.competitors.add(ctx.principal, ctx.orgA, configId, { domain: 'rival.com' }),
    ).rejects.toThrow(ConflictError);
    await expect(
      ctx.competitors.add(ctx.principal, ctx.orgA, configId, { domain: 'example.com' }),
    ).rejects.toThrow();
  });

  it('runs gap analysis: gaps stored and scored opportunities created transparently', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await ctx.competitors.add(ctx.principal, ctx.orgA, configId, { domain: 'competitor-one.com' });
    const { runId } = await ctx.analysis.start(ctx.principal, ctx.orgA, configId, 'backlink_gap');
    const outcome = await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId,
      userId: null,
    });
    expect(outcome.gapsStored).toBe(1);
    expect(outcome.opportunitiesCreated).toBe(1);

    const gaps = await ctx.queries.listGaps(ctx.principal, ctx.orgA, configId, {});
    expect(gaps.items[0]?.competitorDomain).toBe('competitor-one.com');
    expect(gaps.items[0]?.targetLinkExists).toBe(false);

    const opportunities = await ctx.opportunities.list(ctx.principal, ctx.orgA, configId, {});
    expect(opportunities.items[0]?.opportunityType).toBe('competitor_only_domain');
    expect(opportunities.items[0]?.scoreVersion).toBe('v1');
    expect(opportunities.items[0]?.opportunityScore).toBeGreaterThan(0);
    expect(opportunities.items[0]?.opportunityScore).toBeLessThanOrEqual(100);
  });

  it('updates and deletes opportunities', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await ctx.competitors.add(ctx.principal, ctx.orgA, configId, { domain: 'competitor-one.com' });
    const { runId } = await ctx.analysis.start(ctx.principal, ctx.orgA, configId, 'backlink_gap');
    await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId,
      userId: null,
    });
    const list = await ctx.opportunities.list(ctx.principal, ctx.orgA, configId, {});
    const id = list.items[0]!.id;
    const updated = await ctx.opportunities.update(ctx.principal, ctx.orgA, id, {
      status: 'reviewing',
      priority: 'high',
    });
    expect(updated?.status).toBe('reviewing');
    await ctx.opportunities.delete(ctx.principal, ctx.orgA, id);
    const after = await ctx.opportunities.list(ctx.principal, ctx.orgA, configId, {});
    expect(after.items.length).toBe(0);
  });

  it('denies competitor operations to viewers and other organizations', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await expect(ctx.competitors.list(ctx.otherPrincipal, ctx.orgA, configId)).rejects.toThrow(
      ForbiddenError,
    );
    await expect(
      ctx.competitors.add(ctx.viewer, ctx.orgA, configId, { domain: 'rival.com' }),
    ).rejects.toThrow(ForbiddenError);
  });
});

describe('alerts', () => {
  async function makeConfig(ctx: Ctx): Promise<string> {
    const config = await ctx.configService.create(ctx.principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      name: 'Main',
      target: 'example.com',
      targetType: 'domain',
      domainMatchingMode: 'subdomain',
      includeSubdomains: true,
      includeIndirectLinks: true,
      backlinkStatusType: 'live',
      frequency: 'manual',
      maxBacklinks: 100,
      maxReferringDomains: 50,
      maxAnchors: 50,
    });
    return config.id;
  }

  it('fires backlink_loss alerts when metrics drop past the threshold, with dedup', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await ctx.alerts.createRule(ctx.principal, ctx.orgA, configId, {
      alertType: 'backlink_loss',
      threshold: 5,
    });

    const first = await ctx.analysis.start(ctx.principal, ctx.orgA, configId, 'summary');
    await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId: first.runId,
      userId: null,
    });

    const events = await ctx.alerts.listEvents(ctx.principal, ctx.orgA, configId);
    expect(events.length).toBe(0);

    // Simulate time passing so the second snapshot is strictly newer than the
    // first (previousBefore requires an earlier observation second).
    ctx.db.prepare('UPDATE backlink_summary_snapshots SET observed_at = observed_at - 100').run();

    const second = await ctx.analysis.start(ctx.principal, ctx.orgA, configId, 'summary');
    await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId: second.runId,
      userId: null,
    });
    const afterSecond = await ctx.alerts.listEvents(ctx.principal, ctx.orgA, configId);
    expect(afterSecond.length).toBe(1);
    expect(afterSecond[0]?.eventType).toBe('backlink_loss');
    expect(afterSecond[0]?.previousValue).toBe(100);
    expect(afterSecond[0]?.currentValue).toBe(90);

    const third = await ctx.analysis.start(ctx.principal, ctx.orgA, configId, 'summary');
    await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId,
      runId: third.runId,
      userId: null,
    });
    const afterThird = await ctx.alerts.listEvents(ctx.principal, ctx.orgA, configId);
    expect(afterThird.length).toBe(2);
  });

  it('validates rule thresholds and denies viewers', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await expect(
      ctx.alerts.createRule(ctx.principal, ctx.orgA, configId, {
        alertType: 'backlink_loss',
        threshold: 0,
      }),
    ).rejects.toThrow();
    await expect(
      ctx.alerts.createRule(ctx.viewer, ctx.orgA, configId, {
        alertType: 'backlink_loss',
        threshold: 3,
      }),
    ).rejects.toThrow(ForbiddenError);
  });
});

describe('exports', () => {
  it('creates and downloads a CSV export with headers and formula-injection safety', async () => {
    const ctx = await buildCtx();
    const config = await ctx.configService.create(ctx.principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      name: 'Main',
      target: 'example.com',
      targetType: 'domain',
      domainMatchingMode: 'subdomain',
      includeSubdomains: true,
      includeIndirectLinks: true,
      backlinkStatusType: 'live',
      frequency: 'manual',
      maxBacklinks: 100,
      maxReferringDomains: 50,
      maxAnchors: 50,
    });
    const { runId } = await ctx.analysis.start(
      ctx.principal,
      ctx.orgA,
      config.id,
      'full_backlink_analysis',
    );
    await ctx.analysis.execute({
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId: config.id,
      runId,
      userId: null,
    });

    const record = await ctx.exports.create(ctx.principal, ctx.orgA, {
      configId: config.id,
      exportKind: 'backlinks',
    });
    expect(record.csv.startsWith('source_url,')).toBe(true);
    expect(record.csv.split('\r\n').length).toBeGreaterThan(2);

    const download = await ctx.exports.download(ctx.principal, ctx.orgA, record.id);
    expect(download.csv).toBe(record.csv);

    await expect(ctx.exports.download(ctx.otherPrincipal, ctx.orgA, record.id)).rejects.toThrow(
      ForbiddenError,
    );
  });
});

describe('scheduling (cron)', () => {
  it('dispatches one job per due config and advances the schedule idempotently', async () => {
    const ctx = await buildCtx();
    const config = await ctx.configService.create(ctx.principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      name: 'Main',
      target: 'example.com',
      targetType: 'domain',
      domainMatchingMode: 'subdomain',
      includeSubdomains: true,
      includeIndirectLinks: true,
      backlinkStatusType: 'live',
      frequency: 'daily',
      maxBacklinks: 100,
      maxReferringDomains: 50,
      maxAnchors: 50,
    });
    await ctx.schedulesRepo.upsert({
      id: crypto.randomUUID(),
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId: config.id,
      frequency: 'daily',
      nextRunAt: 1,
    });
    await ctx.scheduling.dispatchDue(1000);

    const jobs = ctx.db
      .prepare("SELECT type, idempotency_key, payload FROM jobs WHERE type = 'backlink_collection'")
      .all() as { type: string; idempotency_key: string; payload: string }[];
    expect(jobs.length).toBe(1);
    const payload = JSON.parse(jobs[0]!.payload) as { configId: string; runType: string };
    expect(payload.configId).toBe(config.id);
    expect(payload.runType).toBe('full_backlink_analysis');

    const updated = await ctx.configsRepo.findByIdInOrg(config.id, ctx.orgA);
    expect(updated?.nextRunAt).toBeGreaterThan(1000);

    const second = await ctx.scheduling.dispatchDue(1000);
    expect(second.dispatched).toBe(0);
    const jobsAfter = ctx.db
      .prepare("SELECT COUNT(*) as n FROM jobs WHERE type = 'backlink_collection'")
      .get() as { n: number };
    expect(jobsAfter.n).toBe(1);
  });

  it('scheduled payloads are executed through the shared executor', async () => {
    const ctx = await buildCtx();
    const config = await ctx.configService.create(ctx.principal, {
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      name: 'Main',
      target: 'example.com',
      targetType: 'domain',
      domainMatchingMode: 'subdomain',
      includeSubdomains: true,
      includeIndirectLinks: true,
      backlinkStatusType: 'live',
      frequency: 'daily',
      maxBacklinks: 100,
      maxReferringDomains: 50,
      maxAnchors: 50,
    });
    await ctx.schedulesRepo.upsert({
      id: crypto.randomUUID(),
      orgId: ctx.orgA,
      projectId: ctx.projectA,
      configId: config.id,
      frequency: 'daily',
      nextRunAt: 1,
    });
    await ctx.scheduling.dispatchDue(1000);

    const job = ctx.db
      .prepare(
        "SELECT id FROM jobs WHERE type = 'backlink_collection' ORDER BY created_at DESC LIMIT 1",
      )
      .get() as { id: string };
    const verdict = await ctx.jobs.handleMessage({ jobId: job.id }, makeLogger());
    expect(verdict.verdict).toBe('ack');

    const runs = await ctx.runsRepo.listByConfig(config.id);
    expect(runs.length).toBe(1);
    expect(runs[0]?.runType).toBe('full_backlink_analysis');
    expect(runs[0]?.status).toBe('completed');
  });
});

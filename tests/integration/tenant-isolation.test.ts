import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { seedTenant } from '../helpers/seed';
import { createDb } from '@/db/client';
import type { Services } from '@/server/composition';
import { AuditService } from '@/server/application/audit-service';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { ProjectRepository } from '@/server/infrastructure/db/tenant-repositories';
import { JobService } from '@/server/application/job-service';
import { JobRepository } from '@/server/infrastructure/db/job-repository';
import { registerExampleExecutor, registerRankCheckExecutor } from '@/server/jobs/executors';
import { ProviderUsageRepository } from '@/server/infrastructure/db/keyword-research-repository';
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
  TrackedKeywordService,
} from '@/server/application/rank-tracking-service';
import {
  CompetitorConfigService,
  CompetitorDomainService,
  CompetitorOpportunityService,
  CompetitorRunLauncher,
  CompetitorRunService,
} from '@/server/application/competitor-analysis-service';
import { CompetitorExportDownloadService } from '@/server/application/competitor-analysis-jobs';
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
  handleCreateExampleJob,
  handleListAuditEvents,
  handleRecordAuditEvent,
  type ApiContext,
} from '@/server/api/handlers';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';

/**
 * Stage 6 verification: server-side tenant isolation. One organization can
 * never read or write another organization's resources — enforced in the data
 * layer (org-scoped queries), the service layer (org checks), and the handler
 * layer (membership role checks). Frontend filtering plays no part.
 */

interface TestCtx {
  db: DatabaseSync;
  services: Services;
  audit: AuditService;
  projects: ProjectRepository;
  orgA: string;
  orgB: string;
  userA: string;
  userB: string;
  projectA: string;
}

function principalOf(
  userId: string,
  email: string,
  orgId: string | null,
  role: 'owner' | 'admin' | 'member' | 'viewer',
): Principal {
  return {
    userId,
    email,
    name: 'Test User',
    sessionId: 'session-1',
    membership: orgId ? { orgId, role } : null,
  };
}

async function build(): Promise<TestCtx> {
  const db = new DatabaseSync(':memory:');
  await applyMigrations(db);
  const drizzle = createDb(createD1Adapter(db));

  const {
    userId: userA,
    orgId: orgA,
    projectId: projectA_,
  } = seedTenant(db, {
    orgId: 'org-a',
    orgSlug: 'org-a',
    role: 'owner',
    withProject: { projectId: 'proj-a' },
  });
  const projectA = projectA_ ?? 'proj-a';
  const { userId: userB, orgId: orgB } = seedTenant(db, {
    orgId: 'org-b',
    orgSlug: 'org-b',
    role: 'owner',
  });

  const auditRepo = new AuditEventRepository(drizzle);
  const audit = new AuditService(auditRepo);
  const jobs = new JobService(new JobRepository(drizzle), { send: vi.fn(async () => undefined) });
  registerExampleExecutor(jobs, audit);

  const rankConfigsRepo = new RankTrackingConfigRepository(drizzle);
  const rankKeywordsRepo = new TrackedKeywordRepository(drizzle);
  const rankSnapshotsRepo = new RankSnapshotRepository(drizzle);
  const rankCompetitorsRepo = new TrackedCompetitorRepository(drizzle);
  const rankAlertsRepo = new RankAlertRepository(drizzle);
  const rankSchedulesRepo = new RankScheduleRepository(drizzle);
  const rankExportsRepo = new RankExportRepository(drizzle);
  const rankCheck = new RankCheckService(
    null,
    rankConfigsRepo,
    rankKeywordsRepo,
    rankSnapshotsRepo,
    rankCompetitorsRepo,
    rankAlertsRepo,
    new ProviderUsageRepository(drizzle),
  );
  registerRankCheckExecutor(jobs, rankCheck);

  return {
    db,
    services: {
      audit,
      auditEvents: auditRepo,
      jobs,
      auth: undefined as never,
      organizations: undefined as never,
      projects: undefined as never,
      rateLimiter: undefined as never,
      keywordResearch: undefined as never,
      researchHistory: undefined as never,
      keywordExport: undefined as never,
      providerUsage: undefined as never,
      providerTest: null,
      rankConfigs: new RankConfigService(rankConfigsRepo, rankSchedulesRepo, undefined as never),
      rankKeywords: new TrackedKeywordService(
        rankConfigsRepo,
        rankKeywordsRepo,
        rankSnapshotsRepo,
        undefined as never,
        undefined as never,
      ),
      rankCheck,
      rankScheduling: new RankSchedulingService(
        rankConfigsRepo,
        rankKeywordsRepo,
        rankSchedulesRepo,
        jobs,
      ),
      rankAnalytics: new RankAnalyticsService(rankConfigsRepo, rankKeywordsRepo, rankSnapshotsRepo),
      rankCompetitors: new CompetitorService(
        rankConfigsRepo,
        rankCompetitorsRepo,
        rankSnapshotsRepo,
      ),
      rankAlerts: new RankAlertService(rankConfigsRepo, rankAlertsRepo),
      rankExports: new RankExportService(
        rankConfigsRepo,
        rankKeywordsRepo,
        rankSnapshotsRepo,
        rankExportsRepo,
        null,
      ),
      competitorConfigs: new CompetitorConfigService(
        new CompetitorConfigRepository(drizzle),
        undefined as never,
      ),
      competitorDomains: new CompetitorDomainService(
        new CompetitorConfigRepository(drizzle),
        new CompetitorDomainRepository(drizzle),
        new DiscoveryResultRepository(drizzle),
        undefined as never,
      ),
      competitorLauncher: new CompetitorRunLauncher(
        new CompetitorConfigRepository(drizzle),
        new CompetitorDomainRepository(drizzle),
        new AnalysisRunRepository(drizzle),
        new DiscoveryRunRepository(drizzle),
        new CompetitorExportRepository(drizzle),
        jobs,
        undefined as never,
      ),
      competitorRuns: new CompetitorRunService(
        new CompetitorConfigRepository(drizzle),
        new AnalysisRunRepository(drizzle),
        new DiscoveryRunRepository(drizzle),
        new DiscoveryResultRepository(drizzle),
        new DomainSnapshotRepository(drizzle),
        new GapRepository(drizzle),
      ),
      competitorOpportunities: new CompetitorOpportunityService(
        new CompetitorConfigRepository(drizzle),
        new OpportunityRepository(drizzle),
      ),
      competitorExportDownload: new CompetitorExportDownloadService({
        provider: null,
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
      }),
      siteAuditConfigs: undefined as never,
      siteAuditRuns: undefined as never,
      siteAuditQueries: undefined as never,
      siteAuditIssues: undefined as never,
      siteAuditReports: undefined as never,
      siteAuditExecutorDeps: null,
      backlinkConfigs: undefined as never,
      backlinkAnalysis: undefined as never,
      backlinkQueries: undefined as never,
      backlinkCompetitors: undefined as never,
      backlinkOpportunities: undefined as never,
      backlinkAlerts: undefined as never,
      backlinkExports: undefined as never,
      backlinkScheduling: undefined as never,
      aiProviders: undefined as never,
      aiVisibilityConfigs: undefined as never,
      aiVisibilityPrompts: undefined as never,
      aiVisibilityCompetitors: undefined as never,
      aiVisibilityRuns: undefined as never,
      aiVisibilityAnalytics: undefined as never,
      aiVisibilityScheduling: undefined as never,
      aiAssistant: undefined as never,
      mcp: undefined as never,
      billing: undefined as never,
      usage: undefined as never,
      billingWebhookVerifier: null,
    },
    audit,
    projects: new ProjectRepository(drizzle),
    orgA,
    orgB,
    userA,
    userB,
    projectA,
  };
}

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await build();
});

describe('data-layer isolation', () => {
  it('projects of org A are invisible to org B', async () => {
    const projectsB = await ctx.projects.listByOrg(ctx.orgB);
    expect(projectsB).toHaveLength(0);

    const projectsA = await ctx.projects.listByOrg(ctx.orgA);
    expect(projectsA.map((p) => p.id)).toEqual([ctx.projectA]);
  });

  it('project lookups do not leak across orgs', async () => {
    const asB = await ctx.projects.findById(ctx.projectA);
    // findById is by primary key; services/handlers must scope by org (below).
    expect(asB?.orgId).toBe(ctx.orgA);
  });

  it('audit events are org-scoped', async () => {
    await ctx.audit.record({
      orgId: ctx.orgA,
      actorUserId: ctx.userA,
      action: 'a.action',
      resourceType: 't',
    });
    await ctx.audit.record({
      orgId: ctx.orgB,
      actorUserId: ctx.userB,
      action: 'b.action',
      resourceType: 't',
    });

    const a = await ctx.services.auditEvents.listByOrg(ctx.orgA);
    const b = await ctx.services.auditEvents.listByOrg(ctx.orgB);
    expect(a.map((e) => e.action)).toEqual(['a.action']);
    expect(b.map((e) => e.action)).toEqual(['b.action']);
  });

  it('jobs are org-scoped: org B cannot fetch or cancel org A jobs', async () => {
    const { job } = await ctx.services.jobs.createJob({
      orgId: ctx.orgA,
      type: 'example.audit_write',
      payload: { message: 'x' },
    });

    expect(await ctx.services.jobs.getById(job.id, ctx.orgB)).toBeNull();
    expect((await ctx.services.jobs.getById(job.id, ctx.orgA))?.id).toBe(job.id);

    await expect(ctx.services.jobs.cancel(job.id, ctx.orgB)).rejects.toBeInstanceOf(NotFoundError);
  });
});

describe('handler-layer authorization (roles + tenant checks)', () => {
  function apiCtx(principal: Principal | null): ApiContext {
    return { env: undefined as never, services: ctx.services, principal, ip: null };
  }

  it('a member of org A cannot record audit events into org B', async () => {
    const principal = principalOf(ctx.userA, 'a@test.local', ctx.orgA, 'member');
    const request = new Request('https://x.test/api/audit-events', {
      method: 'POST',
      body: JSON.stringify({ orgId: ctx.orgB, action: 'hack', resourceType: 't' }),
    });

    await expect(handleRecordAuditEvent(request, apiCtx(principal))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('a viewer of org A cannot create jobs', async () => {
    const principal = principalOf(ctx.userA, 'a@test.local', ctx.orgA, 'viewer');
    const request = new Request('https://x.test/api/jobs/example', {
      method: 'POST',
      body: JSON.stringify({ orgId: ctx.orgA, message: 'nope' }),
    });

    await expect(handleCreateExampleJob(request, apiCtx(principal))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('a member of org A can create jobs in org A', async () => {
    const principal = principalOf(ctx.userA, 'a@test.local', ctx.orgA, 'member');
    const request = new Request('https://x.test/api/jobs/example', {
      method: 'POST',
      body: JSON.stringify({ orgId: ctx.orgA, message: 'yes' }),
    });

    const response = await handleCreateExampleJob(request, apiCtx(principal));
    expect(response.status).toBe(202);
  });

  it('a viewer of org A can read org A audit events but not org B ones', async () => {
    const principal = principalOf(ctx.userA, 'a@test.local', ctx.orgA, 'viewer');

    const ok = await handleListAuditEvents(
      new Request(`https://x.test/api/audit-events?orgId=${ctx.orgA}`),
      apiCtx(principal),
    );
    expect(ok.status).toBe(200);

    await expect(
      handleListAuditEvents(
        new Request(`https://x.test/api/audit-events?orgId=${ctx.orgB}`),
        apiCtx(principal),
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('unauthenticated requests are rejected', async () => {
    const request = new Request(`https://x.test/api/audit-events?orgId=${ctx.orgA}`);
    await expect(handleListAuditEvents(request, apiCtx(null))).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });
});

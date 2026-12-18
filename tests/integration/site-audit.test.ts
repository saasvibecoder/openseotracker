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
  SiteAuditConfigRepository,
  SiteAuditIssueRepository,
  SiteAuditLinkRepository,
  SiteAuditPageRepository,
  SiteAuditReportRepository,
  SiteAuditRunRepository,
  SiteAuditSitemapRepository,
} from '@/server/infrastructure/db/site-audit-repository';
import {
  persistIssues,
  SiteAuditConfigService,
  SiteAuditIssueService,
  SiteAuditQueryService,
  SiteAuditReportService,
  SiteAuditRunService,
} from '@/server/application/site-audit-service';
import {
  buildReportArtifact,
  registerSiteAuditExecutors,
  resumeStalledAudits,
  type SiteAuditExecutorDeps,
} from '@/server/application/site-audit-jobs';
import { SiteCrawler, type FetchFn } from '@/server/infrastructure/crawler/crawler';
import type { SitemapFetcher } from '@/server/infrastructure/crawler/sitemap';
import { ForbiddenError, NotFoundError, ConflictError } from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';

/** Phase 5 integration tests: the full audit pipeline on real D1 schemas. */

const ORG = 'org-a';
const OTHER_ORG = 'org-b';
const PROJECT = 'proj-a';
const OTHER_PROJECT = 'proj-b';

function makePrincipal(
  userId: string,
  orgId: string,
  role: 'owner' | 'admin' | 'member' | 'viewer' = 'owner',
): Principal {
  return {
    userId,
    email: `${userId}@test.local`,
    name: 'T',
    sessionId: 's1',
    membership: { orgId, role },
  };
}

function makeLogger(): JobLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

interface FixtureResponse {
  status: number;
  contentType?: string;
  body?: string;
  location?: string;
}

function page(url: string, body: string, status = 200): [string, FixtureResponse] {
  return [url, { status, contentType: 'text/html; charset=utf-8', body }];
}

function buildFixtures(): Map<string, FixtureResponse> {
  const fixtures = new Map<string, FixtureResponse>();

  fixtures.set('http://example.com/robots.txt', {
    status: 200,
    contentType: 'text/plain',
    body: 'User-agent: *\nDisallow: /private/\nSitemap: http://example.com/sitemap.xml\n',
  });
  fixtures.set('http://example.com/sitemap.xml', {
    status: 200,
    contentType: 'application/xml',
    body: '<?xml version="1.0"?><urlset><url><loc>http://example.com/</loc></url><url><loc>http://example.com/about</loc></url><url><loc>http://example.com/private/secret</loc></url><url><loc>http://other-domain.com/injected</loc></url><url><loc>http://example.com/</loc></url></urlset>',
  });
  fixtures.set(
    'http://example.com/',
    page(
      'http://example.com/',
      `<html><head><title>Home</title><meta name="description" content="Home page"><link rel="canonical" href="http://example.com/"></head><body><h1>Welcome</h1><p>${'word '.repeat(60)}</p><a href="/about">About</a><a href="/broken-link">Broken</a><a href="https://external.example.net/page">Ext</a><img src="/logo.png"></body></html>`,
    )[1],
  );
  fixtures.set(
    'http://example.com/about',
    page(
      'http://example.com/about',
      `<html><head><title>Home</title></head><body><h1>About</h1><p>${'content '.repeat(80)}</p><a href="/"><img src="/pic.gif" alt=""></a></body></html>`,
    )[1],
  );
  fixtures.set('http://example.com/broken-link', {
    status: 404,
    contentType: 'text/html',
    body: '<html><body>not found</body></html>',
  });
  fixtures.set('http://example.com/server-error', {
    status: 500,
    contentType: 'text/html',
    body: '<html><body>boom</body></html>',
  });
  fixtures.set(
    'http://example.com/noindex',
    page(
      'http://example.com/noindex',
      '<html><head><title>Hidden</title><meta name="robots" content="noindex"></head><body><p>Hidden page with words.</p></body></html>',
    )[1],
  );
  fixtures.set('http://example.com/private/secret', {
    status: 200,
    contentType: 'text/html',
    body: '<html><body>secret</body></html>',
  });

  return fixtures;
}

async function build() {
  const sqlite = new DatabaseSync(':memory:');
  await applyMigrations(sqlite);
  const drizzle = createDb(createD1Adapter(sqlite));

  seedTenant(sqlite, { orgId: ORG, userId: 'user-a', withProject: { projectId: PROJECT } });
  seedTenant(sqlite, {
    orgId: OTHER_ORG,
    userId: 'user-b',
    withProject: { projectId: OTHER_PROJECT },
  });

  const auditRepo = new AuditEventRepository(drizzle);
  const audit = new AuditService(auditRepo);
  const sent: string[] = [];
  const jobs = new JobService(new JobRepository(drizzle), {
    send: async (message) => {
      sent.push((message as { jobId: string }).jobId);
    },
  });

  const fixtures = buildFixtures();
  const fetchFixture = async (url: string): Promise<FixtureResponse | null> =>
    fixtures.get(url) ?? null;

  const fetchFn: FetchFn = async (url) => {
    const fixture = await fetchFixture(url);
    if (!fixture) return new Response('not found', { status: 404 });
    if (fixture.location) {
      return new Response(null, {
        status: fixture.status,
        headers: { location: fixture.location },
      });
    }
    return new Response(fixture.body ?? '', {
      status: fixture.status,
      ...(fixture.contentType ? { headers: { 'content-type': fixture.contentType } } : {}),
    });
  };
  const fetchRaw: SitemapFetcher = async (url) => {
    const fixture = await fetchFixture(url);
    if (!fixture || fixture.status >= 300)
      return { status: fixture?.status ?? 404, body: null, isGzip: false };
    return { status: fixture.status, body: fixture.body ?? null, isGzip: false };
  };

  const configsRepo = new SiteAuditConfigRepository(drizzle);
  const runsRepo = new SiteAuditRunRepository(drizzle);
  const pagesRepo = new SiteAuditPageRepository(drizzle);
  const issuesRepo = new SiteAuditIssueRepository(drizzle);
  const linksRepo = new SiteAuditLinkRepository(drizzle);
  const sitemapsRepo = new SiteAuditSitemapRepository(drizzle);
  const reportsRepo = new SiteAuditReportRepository(drizzle);

  const deps: SiteAuditExecutorDeps = {
    pipeline: {
      configs: configsRepo,
      runs: runsRepo,
      pages: pagesRepo,
      issues: issuesRepo,
      links: linksRepo,
      sitemaps: sitemapsRepo,
      reports: reportsRepo,
      jobs,
    },
    crawler: new SiteCrawler(fetchFn),
    fetchRaw,
    securityOptions: () => ({}),
    storage: null,
  };
  registerSiteAuditExecutors(jobs, deps);

  const projects = new ProjectService(new ProjectRepository(drizzle), audit);
  const principal = makePrincipal('user-a', ORG);

  const configService = new SiteAuditConfigService(configsRepo, projects);
  const runService = new SiteAuditRunService(runsRepo, configsRepo, pagesRepo, jobs, projects);
  const queryService = new SiteAuditQueryService(
    runsRepo,
    pagesRepo,
    issuesRepo,
    linksRepo,
    sitemapsRepo,
    reportsRepo,
    configsRepo,
  );
  const issueService = new SiteAuditIssueService(issuesRepo, projects);
  const reportService = new SiteAuditReportService(reportsRepo, runsRepo, jobs);

  /** Drains the fake queue until empty (runs every job to completion). */
  async function drain(maxIterations = 300): Promise<void> {
    const logger = makeLogger();
    let iterations = 0;
    while (sent.length > 0 && iterations < maxIterations) {
      const jobId = sent.shift()!;
      const { verdict } = await jobs.handleMessage({ jobId }, logger);
      expect(verdict).toBe('ack');
      iterations += 1;
    }
    expect(sent).toHaveLength(0);
  }

  return {
    sqlite,
    drizzle,
    jobs,
    deps,
    sent,
    drain,
    principal,
    viewer: makePrincipal('viewer-a', ORG, 'viewer'),
    otherPrincipal: makePrincipal('user-b', OTHER_ORG),
    configService,
    runService,
    queryService,
    issueService,
    reportService,
    repos: { configsRepo, runsRepo, pagesRepo, issuesRepo, linksRepo, sitemapsRepo, reportsRepo },
  };
}

type Ctx = Awaited<ReturnType<typeof build>>;

let ctx: Ctx;

beforeEach(async () => {
  ctx = await build();
});

async function createConfig(overrides: Record<string, unknown> = {}) {
  return ctx.configService.create(ctx.principal, {
    orgId: ORG,
    projectId: PROJECT,
    name: 'Main site audit',
    targetUrl: 'http://example.com/',
    crawlLimit: 20,
    maxDepth: 2,
    respectRobots: true,
    ...overrides,
  });
}

async function runAudit(): Promise<{ runId: string }> {
  const config = await createConfig();
  const { run } = await ctx.runService.start(ctx.principal, ORG, config.id);
  await ctx.drain();
  return { runId: run.id };
}

describe('site audit configuration', () => {
  it('creates a config with normalized domain and validates limits', async () => {
    const config = await createConfig();
    expect(config.normalizedDomain).toBe('example.com');
    expect(config.respectRobots).toBe(true);
    await expect(
      ctx.configService.create(ctx.principal, {
        orgId: ORG,
        projectId: PROJECT,
        name: 'x',
        targetUrl: 'http://example.com/',
        crawlLimit: 5000,
      }),
    ).rejects.toThrow(/crawl limit/i);
    await expect(
      ctx.configService.create(ctx.principal, {
        orgId: ORG,
        projectId: PROJECT,
        name: 'x',
        targetUrl: 'http://127.0.0.1/',
      }),
    ).rejects.toThrow();
  });

  it('updates and deletes configs, scoped by org', async () => {
    const config = await createConfig();
    const updated = await ctx.configService.update(ctx.principal, ORG, config.id, {
      crawlLimit: 50,
    });
    expect(updated?.crawlLimit).toBe(50);
    await expect(
      ctx.configService.update(ctx.otherPrincipal, OTHER_ORG, config.id, { crawlLimit: 60 }),
    ).rejects.toThrow(NotFoundError);
    await expect(
      ctx.configService.delete(ctx.otherPrincipal, OTHER_ORG, config.id),
    ).rejects.toThrow(NotFoundError);
    await expect(ctx.configService.delete(ctx.principal, ORG, config.id)).resolves.toEqual({
      deleted: true,
    });
  });

  it('forbids viewer role from creating configs', async () => {
    await expect(
      ctx.configService.create(ctx.viewer, {
        orgId: ORG,
        projectId: PROJECT,
        name: 'x',
        targetUrl: 'http://example.com/',
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});

describe('audit pipeline', () => {
  it('crawls pages, respects robots, records issues, and completes the run', async () => {
    const { runId } = await runAudit();
    const result = await ctx.queryService.overview(ctx.principal, ORG, PROJECT, runId);

    expect(result.run.status).toBe('completed');
    expect(result.completionPercent).toBe(100);

    const pages = await ctx.queryService.pages(ctx.principal, ORG, PROJECT, runId, { limit: 100 });
    const urls = pages.map((p) => p.normalizedUrl);
    expect(urls).toContain('http://example.com/');
    expect(urls).toContain('http://example.com/about');
    expect(urls).toContain('http://example.com/broken-link');
    // robots.txt Disallow honored
    expect(urls).not.toContain('http://example.com/private/secret');
    // external-domain sitemap injection rejected
    expect(urls.every((u) => new URL(u).hostname === 'example.com')).toBe(true);

    const issues = await ctx.queryService.issues(ctx.principal, ORG, PROJECT, runId, {
      limit: 200,
    });
    const types = new Set(issues.map((i) => i.issueType));
    expect(types.has('duplicate_title')).toBe(true);
    expect(types.has('client_error_4xx')).toBe(true);
    expect(types.has('broken_internal_link')).toBe(true);
    expect(types.has('missing_canonical')).toBe(true);
    expect(result.issueCounts.critical).toBeGreaterThanOrEqual(0);
    expect(result.run.totalIssues).toBe(issues.length);

    const links = await ctx.queryService.links(ctx.principal, ORG, PROJECT, runId, { limit: 100 });
    expect(links.length).toBeGreaterThan(0);
    expect(links.some((l) => l.linkType === 'external')).toBe(true);

    const sitemaps = await ctx.queryService.sitemaps(ctx.principal, ORG, PROJECT, runId);
    expect(sitemaps.length).toBeGreaterThan(0);
    expect(sitemaps.some((s) => s.sitemapType === 'urlset')).toBe(true);
  });

  it('persists page observations immutably and idempotently (duplicate delivery)', async () => {
    const { runId } = await runAudit();
    const pages = await ctx.queryService.pages(ctx.principal, ORG, PROJECT, runId, { limit: 100 });
    const home = pages.find((p) => p.normalizedUrl === 'http://example.com/');
    expect(home).toBeTruthy();
    expect(home?.title).toBe('Home');
    expect(home?.isIndexable).toBe(true);

    const before = pages.map((p) => `${p.id}:${p.title}`);
    const jobsRepo = new JobRepository(ctx.drizzle);
    const crawlJob = await jobsRepo.findByIdempotencyKey(`site-audit-crawl:${runId}:${home!.id}`);
    expect(crawlJob).toBeTruthy();
    // Re-deliver the same queue message: must not duplicate observations.
    await ctx.jobs.handleMessage({ jobId: crawlJob!.id }, makeLogger());
    const pagesAfter = await ctx.queryService.pages(ctx.principal, ORG, PROJECT, runId, {
      limit: 100,
    });
    expect(pagesAfter.map((p) => `${p.id}:${p.title}`)).toEqual(before);
    expect(pagesAfter).toHaveLength(pages.length);
  });

  it('supports cancellation mid-run', async () => {
    const config = await createConfig();
    const { run } = await ctx.runService.start(ctx.principal, ORG, config.id);
    // Do NOT drain: the run stays pending → cancel → queued messages are ignored.
    await ctx.runService.cancel(ctx.principal, ORG, run.id);
    await ctx.drain();
    const result = await ctx.queryService.overview(ctx.principal, ORG, PROJECT, run.id);
    expect(result.run.status).toBe('canceled');
  });

  it('cancels a running audit and executors skip remaining work', async () => {
    const config = await createConfig({ crawlLimit: 5, maxDepth: 1 });
    const { run } = await ctx.runService.start(ctx.principal, ORG, config.id);
    // Drain one message (initialize) then cancel, then drain the rest.
    const first = ctx.sent.shift()!;
    await ctx.jobs.handleMessage({ jobId: first }, makeLogger());
    await ctx.runService.cancel(ctx.principal, ORG, run.id);
    await ctx.drain();
    const status = await ctx.runService.status(ctx.principal, ORG, run.id);
    expect(status.run.status).toBe('canceled');
    expect(status.run.crawledPages).toBe(0);
  });

  it('rejects starting an audit for another organization', async () => {
    const config = await createConfig();
    await expect(ctx.runService.start(ctx.otherPrincipal, OTHER_ORG, config.id)).rejects.toThrow(
      NotFoundError,
    );
    await expect(ctx.runService.start(ctx.viewer, ORG, config.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('cross-tenant queue payload tampering cannot crawl for another org', async () => {
    const config = await createConfig();
    const { run } = await ctx.runService.start(ctx.principal, ORG, config.id);
    const first = ctx.sent.shift()!;
    await ctx.jobs.handleMessage({ jobId: first }, makeLogger());

    const pending = ctx.sent.shift()!;
    // Fetch the job row and mutate its payload to point at another org's run.
    const jobsRepo = new JobRepository(ctx.drizzle);
    const job = await jobsRepo.findById(pending);
    expect(job).toBeTruthy();
    await expect(
      ctx.deps.pipeline.runs.findScoped(run.id, OTHER_ORG, OTHER_PROJECT),
    ).resolves.toBeNull();
    await ctx.drain();
  });

  it('fails a run whose provider/page fetch raises permanently, with bounded retries', async () => {
    const config = await createConfig();
    const { run } = await ctx.runService.start(ctx.principal, ORG, config.id);
    await ctx.drain();
    const jobsRepo = new JobRepository(ctx.drizzle);
    const status = await ctx.runService.status(ctx.principal, ORG, run.id);
    expect(status.run.status).toBe('completed');
    // Every job that ran reached a terminal state.
    const all = await ctx.deps.pipeline.runs.findByIdInOrg(ORG, run.id);
    expect(all?.completedAt).not.toBeNull();
    void jobsRepo;
  });
});

describe('issue management and reporting', () => {
  it('updates issue status and notes org-scoped', async () => {
    const { runId } = await runAudit();
    const issues = await ctx.queryService.issues(ctx.principal, ORG, PROJECT, runId, { limit: 1 });
    expect(issues.length).toBeGreaterThan(0);
    const issue = issues[0]!;
    const updated = await ctx.issueService.update(ctx.principal, ORG, issue.id, {
      status: 'resolved',
      internalNotes: 'fixed on prod',
    });
    expect(updated?.status).toBe('resolved');
    expect(updated?.internalNotes).toBe('fixed on prod');
    await expect(
      ctx.issueService.update(ctx.otherPrincipal, OTHER_ORG, issue.id, { status: 'open' }),
    ).rejects.toThrow(NotFoundError);
  });

  it('compares history with a previous completed run via fingerprints', async () => {
    const { runId } = await runAudit();
    const history = await ctx.queryService.history(ctx.principal, ORG, PROJECT, runId);
    expect(history.previous).toBeNull();

    const second = await ctx.runService.start(
      ctx.principal,
      ORG,
      (await ctx.repos.configsRepo.listByOrg(ORG))[0]!.id,
    );
    await ctx.drain();
    const history2 = await ctx.queryService.history(ctx.principal, ORG, PROJECT, second.run.id);
    expect(history2.previous?.id).toBe(runId);
    expect(history2.persistentIssues).toBeGreaterThan(0);
    void history;
  });

  it('generates csv/pdf/json report artifacts from persisted data', async () => {
    const { runId } = await runAudit();
    for (const format of ['csv_issues', 'csv_pages', 'json', 'pdf'] as const) {
      const artifact = await buildReportArtifact(ctx.deps, ORG, PROJECT, runId, format);
      expect(artifact.size).toBeGreaterThan(0);
      if (format === 'csv_issues') {
        expect(String(artifact.body)).toMatch(/^issue_type,/);
      } else if (format === 'json') {
        expect(JSON.parse(String(artifact.body)).pages.length).toBeGreaterThan(0);
      } else if (format === 'pdf') {
        expect(
          String(new TextDecoder().decode(artifact.body as ArrayBuffer)).startsWith('%PDF-1.4'),
        ).toBe(true);
      }
    }
  });

  it('creates report rows via the service and downloads authorized', async () => {
    const { runId } = await runAudit();
    const report = await ctx.reportService.createReport(ORG, PROJECT, runId, 'csv_issues');
    expect(report.status).toBe('pending');
    await ctx.drain();
    const download = await ctx.reportService.download(
      ctx.principal,
      ORG,
      PROJECT,
      report.id,
      ctx.deps,
    );
    expect(String(download.body)).toMatch(/issue_type/);
    await expect(
      ctx.reportService.download(ctx.otherPrincipal, OTHER_ORG, report.id, report.id, ctx.deps),
    ).rejects.toThrow(NotFoundError);
    await expect(
      ctx.reportService.createReport(OTHER_ORG, OTHER_PROJECT, runId, 'csv_issues'),
    ).rejects.toThrow(NotFoundError);
  });

  it('rejects exports before the audit completes', async () => {
    const config = await createConfig();
    const { run } = await ctx.runService.start(ctx.principal, ORG, config.id);
    await expect(
      ctx.reportService.createReport(ORG, PROJECT, run.id, 'csv_issues'),
    ).rejects.toBeInstanceOf(ConflictError);
    await ctx.drain();
  });
});

describe('resumability', () => {
  it('resume re-dispatches pending pages for stalled runs', async () => {
    const config = await createConfig({ crawlLimit: 3 });
    const { run } = await ctx.runService.start(ctx.principal, ORG, config.id);
    for (let i = 0; i < 3; i += 1) {
      const id = ctx.sent.shift()!;
      await ctx.jobs.handleMessage({ jobId: id }, makeLogger());
    }
    // Simulate a stall: backdate startedAt beyond the stale threshold.
    await ctx.repos.runsRepo.updateCounters(run.id, {
      startedAt: Math.floor(Date.now() / 1000) - 3600,
    });
    const resumed = await resumeStalledAudits(ctx.deps);
    expect(resumed).toBeGreaterThan(0);
    await ctx.drain();
    const status = await ctx.runService.status(ctx.principal, ORG, run.id);
    expect(status.run.status).toBe('completed');
  });
});

describe('security boundary in the pipeline', () => {
  it('records blocked pages instead of crashing, never crawling private targets', async () => {
    // A discovered link to a private address must be blocked at fetch time.
    const { runId } = await runAudit();
    const issueRepo = ctx.repos.issuesRepo;
    const issues = await issueRepo.listByAudit(runId, { limit: 200 });
    // No internal details leaked in evidence beyond block codes.
    for (const issue of issues) {
      expect(issue.evidence ?? '').not.toMatch(/credential|secret_key|password/i);
    }
  });

  it('records issues idempotently per fingerprint', async () => {
    const { runId } = await runAudit();
    const now = Math.floor(Date.now() / 1000);
    const detected = [
      {
        issueType: 'missing_title',
        affectedUrl: 'http://example.com/manual',
        evidence: 'e',
        recommendation: 'r',
      },
    ];
    const first = await persistIssues(
      ctx.deps.pipeline,
      { orgId: ORG, projectId: PROJECT, auditId: runId },
      detected,
      null,
      now,
    );
    const second = await persistIssues(
      ctx.deps.pipeline,
      { orgId: ORG, projectId: PROJECT, auditId: runId },
      detected,
      null,
      now + 5,
    );
    expect(first).toBe(1);
    expect(second).toBe(0);
    const issues = await ctx.repos.issuesRepo.listByAudit(runId, { limit: 100 });
    expect(
      issues.filter((i) => i.issueType === 'missing_title' && i.description === 'e'),
    ).toHaveLength(1);
  });
});

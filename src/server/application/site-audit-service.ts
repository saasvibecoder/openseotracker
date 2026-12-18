import { assertCan } from '@/server/domain/authorization';
import { validateCrawlUrl } from '@/server/domain/crawler-security';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';
import {
  AUDIT_THRESHOLDS,
  categoryFor,
  domainOfUrl,
  fingerprintHash,
  normalizeAuditUrl,
  severityFor,
  type AuditSeverity,
} from '@/server/domain/site-audit';
export { AUDIT_THRESHOLDS };
import type {
  SiteAuditConfigRepository,
  SiteAuditIssueRepository,
  SiteAuditLinkRepository,
  SiteAuditPageRepository,
  SiteAuditReportRepository,
  SiteAuditRunRepository,
  SiteAuditSitemapRepository,
} from '@/server/infrastructure/db/site-audit-repository';
import { type IssueInsert } from '@/server/infrastructure/db/site-audit-repository';
import {
  buildReportArtifact,
  type AuditReportFormat,
  type SiteAuditExecutorDeps,
} from './site-audit-jobs';
import type { ProjectService } from './project-service';
import type { JobService } from './job-service';

/**
 * Site-audit application services (Phase 5). All operations authorize the
 * principal server-side and scope every read/write to the organization and
 * project. No synthetic data: everything below reads rows persisted by the
 * audit pipeline.
 */

export const SITE_AUDIT_JOB_TYPES = {
  initialize: 'audit.initialize',
  discover: 'audit.discover',
  frontier: 'audit.frontier',
  crawlPage: 'audit.crawl-page',
  analyzePage: 'audit.analyze-page',
  checkLinks: 'audit.check-links',
  aggregate: 'audit.aggregate',
  generateReport: 'audit.generate-report',
} as const;

export const AUDIT_CRAWL_LIMIT_MAX = 1000;
export const AUDIT_MAX_DEPTH_MAX = 10;

export interface CreateAuditConfigInput {
  orgId: string;
  projectId: string;
  name: string;
  targetUrl: string;
  crawlLimit?: number | undefined;
  maxDepth?: number | undefined;
  includeSubdomains?: boolean | undefined;
  respectRobots?: boolean | undefined;
  sitemapUrl?: string | null | undefined;
  excludedPaths?: string[] | undefined;
  includedPaths?: string[] | undefined;
  crawlFrequency?: 'manual' | 'daily' | 'weekly' | undefined;
}

export class SiteAuditConfigService {
  constructor(
    private readonly configs: SiteAuditConfigRepository,
    private readonly projects: ProjectService,
  ) {}

  async create(principal: Principal, input: CreateAuditConfigInput) {
    assertCan(principal, input.orgId, 'project:create');
    const project = await this.projects.get(principal, input.orgId, input.projectId);

    const normalized = normalizeAuditUrl(input.targetUrl);
    if (!normalized) throw new ValidationError('Target URL must be an absolute http(s) URL');
    await validateCrawlUrl(normalized);
    const domain = domainOfUrl(normalized);
    if (!domain) throw new ValidationError('Target URL must have a valid hostname');

    const crawlLimit = input.crawlLimit ?? 100;
    const maxDepth = input.maxDepth ?? 3;
    if (crawlLimit < 1 || crawlLimit > AUDIT_CRAWL_LIMIT_MAX) {
      throw new ValidationError(`Crawl limit must be between 1 and ${AUDIT_CRAWL_LIMIT_MAX}`);
    }
    if (maxDepth < 0 || maxDepth > AUDIT_MAX_DEPTH_MAX) {
      throw new ValidationError(`Max depth must be between 0 and ${AUDIT_MAX_DEPTH_MAX}`);
    }
    if (input.sitemapUrl) {
      const sitemap = normalizeAuditUrl(input.sitemapUrl);
      if (!sitemap) throw new ValidationError('Sitemap URL must be an absolute http(s) URL');
    }

    return this.configs.create({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      projectId: project.id,
      name: input.name.trim(),
      targetUrl: normalized,
      normalizedDomain: domain,
      crawlLimit,
      maxDepth,
      includeSubdomains: input.includeSubdomains ?? false,
      respectRobots: input.respectRobots ?? true,
      sitemapUrl: input.sitemapUrl ? normalizeAuditUrl(input.sitemapUrl) : null,
      excludedPaths: input.excludedPaths ?? [],
      includedPaths: input.includedPaths ?? [],
      crawlFrequency: input.crawlFrequency ?? 'manual',
      createdBy: principal.userId,
    });
  }

  async list(principal: Principal, orgId: string, projectId?: string | undefined) {
    assertCan(principal, orgId, 'project:read');
    return this.configs.listByOrg(orgId, projectId);
  }

  async get(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Audit configuration not found');
    return config;
  }

  async update(
    principal: Principal,
    orgId: string,
    configId: string,
    patch: {
      name?: string | undefined;
      crawlLimit?: number | undefined;
      maxDepth?: number | undefined;
      includeSubdomains?: boolean | undefined;
      respectRobots?: boolean | undefined;
      sitemapUrl?: string | null | undefined;
      excludedPaths?: string[] | undefined;
      includedPaths?: string[] | undefined;
      crawlFrequency?: 'manual' | 'daily' | 'weekly' | undefined;
      status?: 'active' | 'paused' | undefined;
    },
  ) {
    assertCan(principal, orgId, 'project:create');
    const existing = await this.configs.findByIdInOrg(orgId, configId);
    if (!existing) throw new NotFoundError('Audit configuration not found');

    const update: Record<string, unknown> = {};
    if (patch.name !== undefined) {
      if (!patch.name.trim()) throw new ValidationError('Name cannot be empty');
      update.name = patch.name.trim();
    }
    if (patch.crawlLimit !== undefined) {
      if (patch.crawlLimit < 1 || patch.crawlLimit > AUDIT_CRAWL_LIMIT_MAX) {
        throw new ValidationError(`Crawl limit must be between 1 and ${AUDIT_CRAWL_LIMIT_MAX}`);
      }
      update.crawlLimit = patch.crawlLimit;
    }
    if (patch.maxDepth !== undefined) {
      if (patch.maxDepth < 0 || patch.maxDepth > AUDIT_MAX_DEPTH_MAX) {
        throw new ValidationError(`Max depth must be between 0 and ${AUDIT_MAX_DEPTH_MAX}`);
      }
      update.maxDepth = patch.maxDepth;
    }
    if (patch.includeSubdomains !== undefined) update.includeSubdomains = patch.includeSubdomains;
    if (patch.respectRobots !== undefined) update.respectRobots = patch.respectRobots;
    if (patch.sitemapUrl !== undefined) {
      if (patch.sitemapUrl === null) update.sitemapUrl = null;
      else {
        const normalized = normalizeAuditUrl(patch.sitemapUrl);
        if (!normalized) throw new ValidationError('Sitemap URL must be an absolute http(s) URL');
        update.sitemapUrl = normalized;
      }
    }
    if (patch.excludedPaths !== undefined) update.excludedPaths = patch.excludedPaths;
    if (patch.includedPaths !== undefined) update.includedPaths = patch.includedPaths;
    if (patch.crawlFrequency !== undefined) update.crawlFrequency = patch.crawlFrequency;
    if (patch.status !== undefined) update.status = patch.status;

    const updated = await this.configs.update(orgId, configId, update);
    if (!updated) throw new NotFoundError('Audit configuration not found');
    return updated;
  }

  async delete(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:create');
    const deleted = await this.configs.delete(orgId, configId);
    if (!deleted) throw new NotFoundError('Audit configuration not found');
    return { deleted: true };
  }
}

export class SiteAuditRunService {
  constructor(
    private readonly runs: SiteAuditRunRepository,
    private readonly configs: SiteAuditConfigRepository,
    private readonly pagesRepo: SiteAuditPageRepository,
    private readonly jobs: JobService,
    private readonly projects: ProjectService,
  ) {}

  /** Starts an audit: creates the run row and enqueues the first pipeline stage. */
  async start(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Audit configuration not found');
    await this.projects.get(principal, orgId, config.projectId);
    if (config.status !== 'active') throw new ConflictError('Audit configuration is paused');

    const run = await this.runs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      configId,
    });
    const { job, deduplicated } = await this.jobs.createJob({
      orgId,
      projectId: config.projectId,
      type: SITE_AUDIT_JOB_TYPES.initialize,
      payload: { auditId: run.id, configId },
      idempotencyKey: `site-audit-init:${run.id}`,
      maxAttempts: 3,
    });
    if (!deduplicated) await this.jobs.dispatch(job);
    return { run, job };
  }

  async cancel(principal: Principal, orgId: string, auditId: string) {
    assertCan(principal, orgId, 'project:create');
    const run = await this.runs.findByIdInOrg(orgId, auditId);
    if (!run) throw new NotFoundError('Audit run not found');
    if (run.status === 'completed' || run.status === 'failed' || run.status === 'canceled') {
      throw new ConflictError(`Audit is already ${run.status}`);
    }
    return this.runs.updateCounters(auditId, {
      status: 'canceled',
      completedAt: Math.floor(Date.now() / 1000),
      errorMessage: 'Canceled by user',
    });
  }

  async status(principal: Principal, orgId: string, auditId: string) {
    assertCan(principal, orgId, 'project:read');
    const run = await this.runs.findByIdInOrg(orgId, auditId);
    if (!run) throw new NotFoundError('Audit run not found');
    const counts = await this.pagesRepo.countByAudit(auditId);
    return { run, pageCounts: counts };
  }

  async listRuns(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Audit configuration not found');
    return this.runs.listByConfig(configId, orgId);
  }
}

export class SiteAuditQueryService {
  constructor(
    private readonly runsRepo: SiteAuditRunRepository,
    private readonly pagesRepo: SiteAuditPageRepository,
    private readonly issuesRepo: SiteAuditIssueRepository,
    private readonly linksRepo: SiteAuditLinkRepository,
    private readonly sitemapsRepo: SiteAuditSitemapRepository,
    private readonly reportsRepo: SiteAuditReportRepository,
    private readonly configsRepo: SiteAuditConfigRepository,
  ) {}

  private async requireRun(orgId: string, projectId: string, auditId: string) {
    const run = await this.runsRepo.findScoped(auditId, orgId, projectId);
    if (!run) throw new NotFoundError('Audit run not found');
    return run;
  }

  async authorize(principal: Principal, orgId: string, projectId: string): Promise<void> {
    assertCan(principal, orgId, 'project:read');
    // projectId is validated against the org by the caller passing a project
    // the principal can read; the run lookup is also org+project scoped.
    if (!projectId) throw new ForbiddenError('Project context required');
  }

  async pages(
    principal: Principal,
    orgId: string,
    projectId: string,
    auditId: string,
    options: {
      limit?: number | undefined;
      offset?: number | undefined;
      status?: 'crawled' | 'uncrawled' | undefined;
    } = {},
  ) {
    await this.authorize(principal, orgId, projectId);
    await this.requireRun(orgId, projectId, auditId);
    return this.pagesRepo.listByAudit(auditId, options);
  }

  async issues(
    principal: Principal,
    orgId: string,
    projectId: string,
    auditId: string,
    options: {
      limit?: number | undefined;
      offset?: number | undefined;
      severity?: string | undefined;
      category?: string | undefined;
      status?: string | undefined;
    } = {},
  ) {
    await this.authorize(principal, orgId, projectId);
    await this.requireRun(orgId, projectId, auditId);
    return this.issuesRepo.listByAudit(auditId, options);
  }

  async links(
    principal: Principal,
    orgId: string,
    projectId: string,
    auditId: string,
    options: {
      limit?: number | undefined;
      offset?: number | undefined;
      type?: 'internal' | 'external' | undefined;
    } = {},
  ) {
    await this.authorize(principal, orgId, projectId);
    await this.requireRun(orgId, projectId, auditId);
    return this.linksRepo.listByAudit(auditId, options);
  }

  async sitemaps(principal: Principal, orgId: string, projectId: string, auditId: string) {
    await this.authorize(principal, orgId, projectId);
    await this.requireRun(orgId, projectId, auditId);
    return this.sitemapsRepo.listByAudit(auditId);
  }

  async overview(principal: Principal, orgId: string, projectId: string, auditId: string) {
    await this.authorize(principal, orgId, projectId);
    const run = await this.requireRun(orgId, projectId, auditId);
    const pageCounts = await this.pagesRepo.countByAudit(auditId);
    const issueCounts = await this.issuesRepo.countsBySeverity(auditId);
    const indexableCount = await this.pagesRepo.countIndexable(auditId);
    const completion =
      pageCounts.total > 0 ? Math.round((pageCounts.crawled / pageCounts.total) * 100) : 0;
    return { run, pageCounts, issueCounts, indexableCount, completionPercent: completion };
  }

  /**
   * Compares this audit with the previous completed audit of the same config
   * using issue fingerprints: new / resolved / persistent issues, plus run
   * coverage deltas. Fingerprints never merge different pages.
   */
  async history(principal: Principal, orgId: string, projectId: string, auditId: string) {
    await this.authorize(principal, orgId, projectId);
    const run = await this.requireRun(orgId, projectId, auditId);
    const previous = await this.runsRepo.latestCompletedBefore(run.configId, orgId, auditId);

    const currentIssues = await this.issuesRepo.listByAudit(auditId, { limit: 500 });
    if (!previous) {
      return {
        run,
        previous: null,
        newIssues: currentIssues.length,
        resolvedIssues: 0,
        persistentIssues: 0,
        coverageChange: null,
      };
    }
    const previousIssues = await this.issuesRepo.listByAudit(previous.id, { limit: 500 });
    const currentFps = new Set(currentIssues.map((i) => i.fingerprint));
    const previousFps = new Set(previousIssues.map((i) => i.fingerprint));
    let newIssues = 0;
    let persistentIssues = 0;
    for (const fp of currentFps) {
      if (previousFps.has(fp)) persistentIssues += 1;
      else newIssues += 1;
    }
    let resolvedIssues = 0;
    for (const fp of previousFps) {
      if (!currentFps.has(fp)) resolvedIssues += 1;
    }
    return {
      run,
      previous,
      newIssues,
      resolvedIssues,
      persistentIssues,
      coverageChange: {
        discoveredPages: run.discoveredPages - previous.discoveredPages,
        crawledPages: run.crawledPages - previous.crawledPages,
      },
    };
  }

  async reports(principal: Principal, orgId: string, projectId: string, auditId: string) {
    await this.authorize(principal, orgId, projectId);
    await this.requireRun(orgId, projectId, auditId);
    return this.reportsRepo.listByAudit(auditId, orgId);
  }
}

export class SiteAuditIssueService {
  constructor(
    private readonly issues: SiteAuditIssueRepository,
    private readonly projects: ProjectService,
  ) {}

  async update(
    principal: Principal,
    orgId: string,
    issueId: string,
    patch: {
      status?: 'open' | 'resolved' | 'ignored' | 'reopened' | undefined;
      internalNotes?: string | null | undefined;
    },
  ) {
    assertCan(principal, orgId, 'project:create');
    const existing = await this.issues.findByIdInOrg(orgId, issueId);
    if (!existing) throw new NotFoundError('Issue not found');
    return this.issues.updateStatus(orgId, issueId, patch);
  }
}

// --- Pipeline helpers shared with the job executors -------------------------

export interface AuditPipelineDeps {
  configs: SiteAuditConfigRepository;
  runs: SiteAuditRunRepository;
  pages: SiteAuditPageRepository;
  issues: SiteAuditIssueRepository;
  links: SiteAuditLinkRepository;
  sitemaps: SiteAuditSitemapRepository;
  reports: SiteAuditReportRepository;
  jobs: JobService;
}

export interface PageAnalysisResult {
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  canonicalUrl: string | null;
  robotsDirectives: string[] | null;
  wordCount: number | null;
  isIndexable: boolean | null;
  links: { href: string; anchorText: string; rel: string[] }[];
  issues: { issueType: string; affectedUrl: string; evidence: string; recommendation: string }[];
}

/** Persists detected issues idempotently; returns number of new rows. */
export async function persistIssues(
  deps: AuditPipelineDeps,
  ctx: { orgId: string; projectId: string; auditId: string },
  detected: { issueType: string; affectedUrl: string; evidence: string; recommendation: string }[],
  pageId: string | null,
  now: number,
): Promise<number> {
  let created = 0;
  for (const d of detected) {
    const fingerprint = fingerprintHash(`${d.issueType}|${d.affectedUrl}`);
    const insert: IssueInsert = {
      id: crypto.randomUUID(),
      orgId: ctx.orgId,
      projectId: ctx.projectId,
      auditId: ctx.auditId,
      pageId,
      issueType: d.issueType,
      category: categoryFor(d.issueType),
      severity: severityFor(d.issueType),
      title: humanIssueTitle(d.issueType),
      description: d.evidence,
      evidence: d.evidence,
      recommendation: d.recommendation,
      fingerprint,
      firstDetectedAt: now,
      lastDetectedAt: now,
    };
    const result = await deps.issues.recordIssue(insert);
    if (result.created) created += 1;
  }
  return created;
}

export function humanIssueTitle(issueType: string): string {
  return issueType
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function severityCounts(issueTypes: string[]): Record<AuditSeverity, number> {
  const counts: Record<AuditSeverity, number> = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const type of issueTypes) counts[severityFor(type)] += 1;
  return counts;
}

export class SiteAuditReportService {
  constructor(
    private readonly reports: SiteAuditReportRepository,
    private readonly runsRepo: SiteAuditRunRepository,
    private readonly jobs: JobService,
  ) {}

  /** Queues an export artifact for a completed audit. */
  async createReport(orgId: string, projectId: string, auditId: string, format: AuditReportFormat) {
    const run = await this.runsRepo.findScoped(auditId, orgId, projectId);
    if (!run) throw new NotFoundError('Audit run not found');
    if (run.status !== 'completed') throw new ConflictError('Audit has not completed yet');
    const report = await this.reports.create({
      id: crypto.randomUUID(),
      orgId,
      projectId,
      auditId,
      reportFormat: format,
    });
    const { job, deduplicated } = await this.jobs.createJob({
      orgId,
      projectId,
      type: SITE_AUDIT_JOB_TYPES.generateReport,
      payload: { auditId, configId: run.configId },
      idempotencyKey: `site-audit-export:${report.id}`,
      maxAttempts: 3,
    });
    if (!deduplicated) await this.jobs.dispatch(job);
    return report;
  }

  /**
   * Authorized download: reads from R2 when the artifact was persisted,
   * otherwise regenerates inline from D1. Never calls external systems.
   */
  async download(
    principal: Principal,
    orgId: string,
    projectId: string,
    reportId: string,
    deps: SiteAuditExecutorDeps | null,
  ): Promise<{ reportId: string; format: AuditReportFormat; body: string | ArrayBuffer }> {
    assertCan(principal, orgId, 'project:read');
    const report = await this.reports.findByIdInOrg(orgId, reportId);
    if (!report || report.projectId !== projectId) throw new NotFoundError('Report not found');
    if (report.status !== 'completed') throw new ConflictError('Report is not ready');

    if (deps?.storage && report.storageKey) {
      const stored = await deps.storage.get(report.storageKey);
      if (stored) {
        const body =
          typeof stored.body === 'string'
            ? stored.body
            : await new Response(stored.body as ReadableStream).arrayBuffer();
        return { reportId: report.id, format: report.reportFormat, body };
      }
    }

    if (!deps) throw new NotFoundError('Report artifact unavailable');
    const artifact = await buildReportArtifact(
      deps,
      orgId,
      projectId,
      report.auditId,
      report.reportFormat,
    );
    return { reportId: report.id, format: report.reportFormat, body: artifact.body };
  }
}

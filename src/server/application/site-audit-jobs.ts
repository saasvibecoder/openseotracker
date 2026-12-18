import type { Job } from '@/db/schema';
import { ConflictError, NotFoundError } from '@/server/domain/errors';
import {
  CrawlBlockedError,
  emptyRobotsRules,
  isAllowedByRobots,
  parseRobotsTxt,
  type RobotsRules,
  type UrlValidationOptions,
} from '@/server/domain/crawler-security';
import {
  domainOfUrl,
  fingerprintHash,
  isPathAllowed,
  normalizeAuditUrl,
} from '@/server/domain/site-audit';
import type { StorageAdapter } from '@/server/infrastructure/storage';
import { buildStorageKey } from '@/server/infrastructure/storage';
import type { SiteCrawler } from '@/server/infrastructure/crawler/crawler';
import { type FetchFn } from '@/server/infrastructure/crawler/crawler';
import {
  SitemapDiscoveryService,
  type SitemapFetcher,
} from '@/server/infrastructure/crawler/sitemap';
import { analyzePage, type AnalyzerThresholds } from '@/server/infrastructure/crawler/html';
import { buildPdf } from '@/server/lib/pdf';
import { persistIssues, SITE_AUDIT_JOB_TYPES, type AuditPipelineDeps } from './site-audit-service';
import { AUDIT_THRESHOLDS } from '@/server/domain/site-audit';
import type { SiteAuditPage } from '@/db/schema';

/**
 * Site-audit pipeline executors (Phase 5).
 *
 * The audit is a durable, resumable workflow built from independent queued
 * stages: initialize → discover → frontier → crawl-page* → analyze-page* →
 * check-links → aggregate → generate-report. Every stage persists progress
 * before continuing, every dispatch is idempotency-keyed, and every executor
 * takes org/project from the JOB ROW so a tampered payload cannot crawl for
 * another tenant. Orchestration runs on the existing Queues infrastructure
 * (the repo has no Workflows binding); each stage is safe to re-run.
 */

export interface SiteAuditFetchers {
  /** Main page fetcher (security-validated, manual redirects). */
  fetch: FetchFn;
  /** Raw sitemap/robots fetcher returning body text. */
  fetchRaw: SitemapFetcher;
}

export interface SiteAuditExecutorDeps {
  pipeline: AuditPipelineDeps;
  crawler: SiteCrawler;
  fetchRaw: SitemapFetcher;
  securityOptions: () => UrlValidationOptions;
  storage: StorageAdapter | null;
  /** Per-domain crawl delay in milliseconds (rate limiting). */
  requestDelayMs?: number;
}

const USER_AGENT_TOKEN = 'openseotracker';
const CRAWL_BATCH = 25;
const MAX_LINK_CHECKS_PER_JOB = 1000;

export function registerSiteAuditExecutors(jobs: DepsJobs, deps: SiteAuditExecutorDeps): void {
  jobs.registerExecutor(SITE_AUDIT_JOB_TYPES.initialize, (payload, job) =>
    runInitialize(deps, payload, job),
  );
  jobs.registerExecutor(SITE_AUDIT_JOB_TYPES.discover, (payload, job) =>
    runDiscover(deps, payload, job),
  );
  jobs.registerExecutor(SITE_AUDIT_JOB_TYPES.frontier, (payload, job) =>
    runFrontier(deps, payload, job),
  );
  jobs.registerExecutor(SITE_AUDIT_JOB_TYPES.crawlPage, (payload, job) =>
    runCrawlPage(deps, payload, job),
  );
  jobs.registerExecutor(SITE_AUDIT_JOB_TYPES.analyzePage, (payload, job) =>
    runAnalyzePage(deps, payload, job),
  );
  jobs.registerExecutor(SITE_AUDIT_JOB_TYPES.checkLinks, (payload, job) =>
    runCheckLinks(deps, payload, job),
  );
  jobs.registerExecutor(SITE_AUDIT_JOB_TYPES.aggregate, (payload, job) =>
    runAggregate(deps, payload, job),
  );
  jobs.registerExecutor(SITE_AUDIT_JOB_TYPES.generateReport, (payload, job) =>
    runGenerateReport(deps, payload, job),
  );
}

interface DepsJobs {
  registerExecutor(type: string, executor: (payload: unknown, job: Job) => Promise<void>): void;
}

function requireStrings<K extends string>(payload: unknown, keys: K[]): Record<K, string> {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error(`Invalid payload: expected object with ${keys.join(', ')}`);
  }
  const record = payload as Record<string, unknown>;
  const out = {} as Record<K, string>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value !== 'string') throw new Error(`Invalid payload: ${key} must be a string`);
    out[key] = value;
  }
  return out;
}

/** Loads the run scoped to the JOB's org/project (tampered payload cannot cross tenants). */
async function loadScopedRun(
  deps: SiteAuditExecutorDeps,
  job: Job,
  payload: { auditId: string; configId: string },
) {
  const run = await deps.pipeline.runs.findScoped(payload.auditId, job.orgId, job.projectId ?? '');
  if (!run) throw new NotFoundError('Audit run not found for this organization');
  const config = await deps.pipeline.configs.findByIdInOrg(job.orgId, payload.configId);
  if (!config || config.projectId !== run.projectId || run.configId !== config.id) {
    throw new NotFoundError('Audit configuration not found for this organization');
  }
  return { run, config };
}

async function isCanceled(
  deps: SiteAuditExecutorDeps,
  job: Job,
  auditId: string,
): Promise<boolean> {
  const run = await deps.pipeline.runs.findScoped(auditId, job.orgId, job.projectId ?? '');
  return run?.status === 'canceled';
}

async function enqueueStage(
  deps: SiteAuditExecutorDeps,
  ctx: { orgId: string; projectId: string },
  type: string,
  payload: unknown,
  idempotencyKey: string,
): Promise<void> {
  const { job, deduplicated } = await deps.pipeline.jobs.createJob({
    orgId: ctx.orgId,
    projectId: ctx.projectId,
    type,
    payload,
    idempotencyKey,
    maxAttempts: 3,
  });
  if (!deduplicated) await deps.pipeline.jobs.dispatch(job);
}

// --- Stage 1: initialize -----------------------------------------------------

async function runInitialize(
  deps: SiteAuditExecutorDeps,
  payload: unknown,
  job: Job,
): Promise<void> {
  const p = requireStrings(payload, ['auditId', 'configId']);
  const { run } = await loadScopedRun(deps, job, p);
  if (run.status === 'canceled') return;

  if (run.status === 'pending') {
    await deps.pipeline.runs.updateCounters(run.id, {
      status: 'running',
      startedAt: Math.floor(Date.now() / 1000),
    });
  }
  await enqueueStage(
    deps,
    { orgId: job.orgId, projectId: job.projectId ?? '' },
    SITE_AUDIT_JOB_TYPES.discover,
    p,
    `site-audit-discover:${run.id}`,
  );
}

// --- Stage 2: discover (robots + sitemaps) ------------------------------------

async function runDiscover(deps: SiteAuditExecutorDeps, payload: unknown, job: Job): Promise<void> {
  const p = requireStrings(payload, ['auditId', 'configId']);
  if (await isCanceled(deps, job, p.auditId)) return;
  const { run, config } = await loadScopedRun(deps, job, p);

  const discovery = new SitemapDiscoveryService(deps.crawler, deps.fetchRaw);
  const robots = await fetchRobots(deps, config.targetUrl);
  const result = await discovery.discover({
    origin: new URL(config.targetUrl).origin,
    robotsSitemaps: robots.sitemaps,
    userSitemapUrl: config.sitemapUrl,
    maxUrls: config.crawlLimit,
  });

  for (const sitemap of result.sitemaps) {
    await deps.pipeline.sitemaps.record({
      id: crypto.randomUUID(),
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      auditId: run.id,
      sitemapUrl: sitemap.sitemapUrl,
      sitemapType: sitemap.outcome.type,
      status: sitemap.outcome.error ? 'failed' : 'ok',
      discoveredUrls: sitemap.outcome.type === 'urlset' ? sitemap.outcome.entries.length : 0,
      validUrls: sitemap.outcome.type === 'urlset' ? sitemap.outcome.entries.length : 0,
      errorMessage: sitemap.outcome.error ?? null,
    });
  }

  await deps.pipeline.runs.updateCounters(run.id, { discoveredPages: result.urls.length });
  await enqueueStage(
    deps,
    { orgId: job.orgId, projectId: job.projectId ?? '' },
    SITE_AUDIT_JOB_TYPES.frontier,
    p,
    `site-audit-frontier:${run.id}`,
  );
}

async function fetchRobots(
  deps: SiteAuditExecutorDeps,
  targetUrl: string,
  respectRobots = true,
): Promise<RobotsRules> {
  if (!respectRobots) {
    return { unreachable: false, crawlDelaySeconds: null, disallow: [], allow: [], sitemaps: [] };
  }
  try {
    const robotsUrl = new URL('/robots.txt', targetUrl).toString();
    const raw = await deps.fetchRaw(robotsUrl);
    if (raw.status < 200 || raw.status >= 300 || raw.body === null) {
      return emptyRobotsRules(`robots.txt returned HTTP ${raw.status}`);
    }
    return parseRobotsTxt(raw.body, USER_AGENT_TOKEN);
  } catch (error) {
    return emptyRobotsRules(error instanceof Error ? error.message : 'robots.txt retrieval failed');
  }
}

// --- Stage 3: frontier ---------------------------------------------------------

async function runFrontier(deps: SiteAuditExecutorDeps, payload: unknown, job: Job): Promise<void> {
  const p = requireStrings(payload, ['auditId', 'configId']);
  if (await isCanceled(deps, job, p.auditId)) return;
  const { run, config } = await loadScopedRun(deps, job, p);

  const robots = await fetchRobots(deps, config.targetUrl, config.respectRobots);
  const startNormalized = normalizeAuditUrl(config.targetUrl);
  if (!startNormalized) throw new NotFoundError('Audit configuration has an invalid target URL');

  const candidates: { url: string; depth: number; from: string | null }[] = [];

  const sitemapUrls = await collectSitemapUrls(
    deps,
    config.targetUrl,
    config.sitemapUrl,
    config.crawlLimit,
  );
  for (const url of sitemapUrls) candidates.push({ url, depth: 0, from: 'sitemap' });
  candidates.push({ url: startNormalized, depth: 0, from: 'start_url' });

  let inserted = 0;
  for (const candidate of candidates) {
    if (inserted >= config.crawlLimit) break;
    if (!isInScopeAndAllowed(config, candidate.url, robots)) continue;
    const totals = await deps.pipeline.pages.countByAudit(run.id);
    if (totals.total >= config.crawlLimit) break;
    const createdId = await deps.pipeline.pages.upsertFrontierEntry({
      id: crypto.randomUUID(),
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      auditId: run.id,
      url: candidate.url,
      normalizedUrl: candidate.url,
      parentUrl: null,
      crawlDepth: candidate.depth,
      discoveredFrom: candidate.from,
    });
    if (createdId) inserted += 1;
  }

  await deps.pipeline.runs.updateCounters(run.id, { discoveredPages: inserted });
  await dispatchCrawlBatch(
    deps,
    { orgId: job.orgId, projectId: job.projectId ?? '' },
    run.id,
    p.configId,
  );
}

async function collectSitemapUrls(
  deps: SiteAuditExecutorDeps,
  targetUrl: string,
  userSitemapUrl: string | null,
  maxUrls: number,
): Promise<string[]> {
  const robots = await fetchRobots(deps, targetUrl);
  const discovery = new SitemapDiscoveryService(deps.crawler, deps.fetchRaw);
  const result = await discovery.discover({
    origin: new URL(targetUrl).origin,
    robotsSitemaps: robots.sitemaps,
    userSitemapUrl,
    maxUrls,
  });
  return result.urls.map((u) => u.url);
}

function isInScopeAndAllowed(
  config: {
    normalizedDomain: string;
    includeSubdomains: boolean;
    excludedPaths: string[];
    includedPaths: string[];
    respectRobots: boolean;
  },
  url: string,
  robots: RobotsRules,
): boolean {
  const domain = domainOfUrl(url);
  if (!domain) return false;
  if (
    domain !== config.normalizedDomain &&
    !(config.includeSubdomains && domain.endsWith(`.${config.normalizedDomain}`))
  ) {
    return false;
  }
  if (!isPathAllowed(url, config.excludedPaths, config.includedPaths)) return false;
  if (config.respectRobots && !isAllowedByRobots(url, robots)) return false;
  return true;
}

async function dispatchCrawlBatch(
  deps: SiteAuditExecutorDeps,
  ctx: { orgId: string; projectId: string },
  auditId: string,
  configId: string,
): Promise<number> {
  const pending = await deps.pipeline.pages.listUncrawled(auditId, CRAWL_BATCH);
  for (const page of pending) {
    await enqueueStage(
      deps,
      ctx,
      SITE_AUDIT_JOB_TYPES.crawlPage,
      { auditId, configId, pageId: page.id },
      `site-audit-crawl:${auditId}:${page.id}`,
    );
  }
  return pending.length;
}

// --- Stage 4/5: crawl + analyze -------------------------------------------------

interface AnalysisPayload {
  issues: { issueType: string; affectedUrl: string; evidence: string; recommendation: string }[];
}

async function runCrawlPage(
  deps: SiteAuditExecutorDeps,
  payload: unknown,
  job: Job,
): Promise<void> {
  const p = requireStrings(payload, ['auditId', 'configId', 'pageId']);
  if (await isCanceled(deps, job, p.auditId)) return;
  const { run, config } = await loadScopedRun(deps, job, p);

  const page = await deps.pipeline.pages.findByIdInOrg(job.orgId, p.pageId);
  if (!page || page.auditId !== run.id) throw new NotFoundError('Page not found for this audit');
  if (page.crawledAt !== null) return; // duplicate delivery — observation already persisted

  const now = Math.floor(Date.now() / 1000);
  let analysisIssues: AnalysisPayload['issues'];
  let failed = false;

  try {
    const result = await deps.crawler.crawlPage(page.url, deps.securityOptions());
    const robotsBlocked = false;
    const thresholds: AnalyzerThresholds = { ...AUDIT_THRESHOLDS };
    const analysis =
      result.bodyText !== null && isProbablyHtml(result.contentType)
        ? analyzePage(
            {
              finalUrl: result.finalUrl,
              normalizedUrl: page.normalizedUrl,
              httpStatus: result.status,
              contentType: result.contentType,
              responseTimeMs: result.responseTimeMs,
              contentSize: result.contentSize,
              crawlDepth: page.crawlDepth ?? 0,
              html: result.bodyText,
            },
            thresholds,
            robotsBlocked,
          )
        : {
            title: null,
            metaDescription: null,
            h1: null,
            canonicalUrl: null,
            robotsDirectives: null,
            wordCount: null,
            isIndexable: result.status >= 200 && result.status < 300 ? false : null,
            issues: [],
            links: [],
            images: [],
          };

    if (result.redirectChain.length >= 2) {
      analysis.issues.push({
        issueType: 'redirect_chain',
        affectedUrl: page.normalizedUrl,
        evidence: `Redirect chain: ${result.redirectChain.join(' -> ')}`,
        recommendation: 'Link directly to the final URL to remove the chain.',
      });
    }
    const chainSet = new Set(result.redirectChain);
    if (chainSet.size < result.redirectChain.length) {
      analysis.issues.push({
        issueType: 'redirect_loop',
        affectedUrl: page.normalizedUrl,
        evidence: `Redirect loop detected: ${result.redirectChain.join(' -> ')}`,
        recommendation: 'Fix the redirect loop on the server.',
      });
    }

    await deps.pipeline.pages.recordObservation(page.id, {
      httpStatus: result.status,
      contentType: result.contentType,
      title: analysis.title,
      metaDescription: analysis.metaDescription,
      h1: analysis.h1,
      canonicalUrl: analysis.canonicalUrl,
      robotsDirectives: analysis.robotsDirectives,
      wordCount: analysis.wordCount,
      responseTimeMs: result.responseTimeMs,
      contentSize: result.contentSize,
      isIndexable: analysis.isIndexable,
      crawledAt: now,
    });

    // Persist links + discover children (bounded by crawl limit and depth).
    if (isProbablyHtml(result.contentType)) {
      await persistLinksAndChildren(
        deps,
        run.id,
        p.configId,
        config,
        job,
        page,
        result.finalUrl,
        analysis.links,
      );
    }

    analysisIssues = analysis.issues;
  } catch (error) {
    failed = true;
    if (error instanceof CrawlBlockedError) {
      const issueType = crawlBlockIssueType(error.code);
      analysisIssues = [
        {
          issueType,
          affectedUrl: page.normalizedUrl,
          evidence: `Crawl blocked: ${error.code}: ${error.message}`,
          recommendation:
            'Check URL reachability; security blocks are logged without internal details.',
        },
      ];
      await deps.pipeline.pages.recordObservation(page.id, {
        httpStatus: null,
        contentType: `blocked:${error.code}`,
        isIndexable: false,
        crawledAt: now,
      });
    } else {
      analysisIssues = [
        {
          issueType: 'crawl_timeout',
          affectedUrl: page.normalizedUrl,
          evidence: 'Request failed or timed out',
          recommendation: 'Verify the URL responds within the audit timeout.',
        },
      ];
      await deps.pipeline.pages.recordObservation(page.id, {
        httpStatus: null,
        isIndexable: false,
        crawledAt: now,
      });
    }
  }

  await persistIssues(
    deps.pipeline,
    { orgId: job.orgId, projectId: job.projectId ?? '', auditId: run.id },
    analysisIssues,
    page.id,
    now,
  );
  await bumpRunPageCounters(deps, run.id, failed);

  await enqueueStage(
    deps,
    { orgId: job.orgId, projectId: job.projectId ?? '' },
    SITE_AUDIT_JOB_TYPES.analyzePage,
    { auditId: run.id, configId: p.configId, pageId: page.id },
    `site-audit-analyze:${run.id}:${page.id}`,
  );
}

function crawlBlockIssueType(code: string): string {
  if (code === 'redirect_depth') return 'redirect_loop';
  if (code === 'crawl_timeout') return 'crawl_timeout';
  if (code === 'response_too_large') return 'response_too_large';
  if (code === 'non_html_content') return 'non_html_content';
  return 'crawl_blocked';
}

function isProbablyHtml(contentType: string | null): boolean {
  return contentType !== null && /text\/html|application\/xhtml\+xml/i.test(contentType);
}

async function bumpRunPageCounters(
  deps: SiteAuditExecutorDeps,
  auditId: string,
  failed: boolean,
): Promise<void> {
  const counts = await deps.pipeline.pages.countByAudit(auditId);
  await deps.pipeline.runs.updateCounters(auditId, {
    crawledPages: counts.crawled,
    failedPages: counts.failed,
  });
  void failed;
}

async function persistLinksAndChildren(
  deps: SiteAuditExecutorDeps,
  auditId: string,
  configId: string,
  config: {
    normalizedDomain: string;
    includeSubdomains: boolean;
    excludedPaths: string[];
    includedPaths: string[];
    crawlLimit: number;
    maxDepth: number;
    respectRobots: boolean;
  },
  job: Job,
  page: SiteAuditPage,
  finalUrl: string,
  links: { href: string; anchorText: string; rel: string[] }[],
): Promise<void> {
  const seen = new Set<string>();
  const rows: {
    id: string;
    orgId: string;
    projectId: string;
    auditId: string;
    sourcePageId: string;
    destinationUrl: string;
    destinationPageId: string | null;
    linkType: 'internal' | 'external';
    anchorText: string | null;
    isFollow: boolean;
    httpStatus: number | null;
  }[] = [];

  for (const link of links.slice(0, 500)) {
    const absolute = absoluteUrl(link.href, finalUrl);
    if (!absolute) continue;
    const normalized = normalizeAuditUrl(absolute);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);

    const domain = domainOfUrl(normalized);
    const sameDomain =
      domain === config.normalizedDomain ||
      (config.includeSubdomains &&
        domain !== null &&
        domain.endsWith(`.${config.normalizedDomain}`));
    const linkType = sameDomain ? 'internal' : 'external';

    rows.push({
      id: crypto.randomUUID(),
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      auditId,
      sourcePageId: page.id,
      destinationUrl: normalized,
      destinationPageId: null,
      linkType,
      anchorText: link.anchorText || null,
      isFollow: !link.rel.includes('nofollow'),
      httpStatus: null,
    });

    if (
      linkType === 'internal' &&
      (page.crawlDepth ?? 0) < config.maxDepth &&
      isPathAllowed(normalized, config.excludedPaths, config.includedPaths)
    ) {
      const totals = await deps.pipeline.pages.countByAudit(auditId);
      if (totals.total >= config.crawlLimit) continue;
      const createdId = await deps.pipeline.pages.upsertFrontierEntry({
        id: crypto.randomUUID(),
        orgId: job.orgId,
        projectId: job.projectId ?? '',
        auditId,
        url: normalized,
        normalizedUrl: normalized,
        parentUrl: page.normalizedUrl,
        crawlDepth: (page.crawlDepth ?? 0) + 1,
        discoveredFrom: page.normalizedUrl,
      });
      if (createdId) {
        await enqueueStage(
          deps,
          { orgId: job.orgId, projectId: job.projectId ?? '' },
          SITE_AUDIT_JOB_TYPES.crawlPage,
          { auditId, configId, pageId: createdId },
          `site-audit-crawl:${auditId}:${createdId}`,
        );
      }
    }
  }

  if (rows.length > 0) await deps.pipeline.links.insertMany(rows);
}

function absoluteUrl(href: string, base: string): string | null {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

async function runAnalyzePage(
  deps: SiteAuditExecutorDeps,
  payload: unknown,
  job: Job,
): Promise<void> {
  const p = requireStrings(payload, ['auditId', 'configId', 'pageId']);
  if (await isCanceled(deps, job, p.auditId)) return;
  const { run } = await loadScopedRun(deps, job, p);
  const page = await deps.pipeline.pages.findByIdInOrg(job.orgId, p.pageId);
  if (!page || page.auditId !== run.id) throw new NotFoundError('Page not found for this audit');

  // Per-page issues were persisted by the crawl stage (which holds the HTML).
  // This stage finalizes analysis state and drives pipeline progression.
  const counts = await deps.pipeline.pages.countByAudit(run.id);
  if (counts.crawled >= counts.total && counts.total > 0) {
    await enqueueStage(
      deps,
      { orgId: job.orgId, projectId: job.projectId ?? '' },
      SITE_AUDIT_JOB_TYPES.checkLinks,
      { auditId: run.id, configId: p.configId },
      `site-audit-links:${run.id}`,
    );
  } else {
    await dispatchCrawlBatch(
      deps,
      { orgId: job.orgId, projectId: job.projectId ?? '' },
      run.id,
      p.configId,
    );
  }
}

// --- Stage 6: check links --------------------------------------------------------

async function runCheckLinks(
  deps: SiteAuditExecutorDeps,
  payload: unknown,
  job: Job,
): Promise<void> {
  const p = requireStrings(payload, ['auditId', 'configId']);
  if (await isCanceled(deps, job, p.auditId)) return;
  const { run } = await loadScopedRun(deps, job, p);

  const unverified = await deps.pipeline.links.listUnverifiedInternal(
    run.id,
    MAX_LINK_CHECKS_PER_JOB,
  );
  const now = Math.floor(Date.now() / 1000);

  for (const link of unverified) {
    try {
      const status = await deps.crawler.checkLink(link.destinationUrl, deps.securityOptions());
      let destinationPageId: string | null = null;
      const dest = await deps.pipeline.pages.findByNormalizedUrl(run.id, link.destinationUrl);
      if (dest) destinationPageId = dest.id;
      await deps.pipeline.links.updateStatus(link.id, status, destinationPageId);

      if (status >= 400) {
        await persistIssues(
          deps.pipeline,
          { orgId: job.orgId, projectId: job.projectId ?? '', auditId: run.id },
          [
            {
              issueType:
                link.linkType === 'internal' ? 'broken_internal_link' : 'broken_external_link',
              affectedUrl: link.destinationUrl,
              evidence: `Link from ${link.destinationUrl} returned HTTP ${status}`,
              recommendation: 'Fix or remove the broken link.',
            },
          ],
          dest?.id ?? null,
          now,
        );
      } else if (status >= 300) {
        await persistIssues(
          deps.pipeline,
          { orgId: job.orgId, projectId: job.projectId ?? '', auditId: run.id },
          [
            {
              issueType: 'redirecting_internal_link',
              affectedUrl: link.destinationUrl,
              evidence: `Link returned HTTP ${status}`,
              recommendation: 'Link directly to the final URL.',
            },
          ],
          dest?.id ?? null,
          now,
        );
      }
    } catch (error) {
      if (error instanceof CrawlBlockedError) {
        await deps.pipeline.links.updateStatus(link.id, 0, null);
      }
    }
  }

  await enqueueStage(
    deps,
    { orgId: job.orgId, projectId: job.projectId ?? '' },
    SITE_AUDIT_JOB_TYPES.aggregate,
    { auditId: run.id, configId: p.configId },
    `site-audit-aggregate:${run.id}`,
  );
}

// --- Stage 7: aggregate ------------------------------------------------------------

async function runAggregate(
  deps: SiteAuditExecutorDeps,
  payload: unknown,
  job: Job,
): Promise<void> {
  const p = requireStrings(payload, ['auditId', 'configId']);
  if (await isCanceled(deps, job, p.auditId)) return;
  const { run } = await loadScopedRun(deps, job, p);

  const now = Math.floor(Date.now() / 1000);
  const crawled = await deps.pipeline.pages.listCrawledWithTitles(run.id);

  const byTitle = new Map<string, SiteAuditPage[]>();
  const byDescription = new Map<string, SiteAuditPage[]>();
  const byContent = new Map<string, SiteAuditPage[]>();
  for (const page of crawled) {
    if (
      page.httpStatus !== null &&
      page.httpStatus >= 200 &&
      page.httpStatus < 300 &&
      page.isIndexable !== false
    ) {
      if (page.title) {
        const key = page.title.trim().toLowerCase();
        byTitle.set(key, [...(byTitle.get(key) ?? []), page]);
      }
      if (page.metaDescription) {
        const key = page.metaDescription.trim().toLowerCase();
        byDescription.set(key, [...(byDescription.get(key) ?? []), page]);
      }
      const contentKey = fingerprintHash(`${page.title ?? ''}|${page.wordCount ?? 0}`);
      byContent.set(contentKey, [...(byContent.get(contentKey) ?? []), page]);
    }
  }

  const crossPageIssues: AnalysisPayload['issues'] = [];
  for (const [, pages] of byTitle) {
    if (pages.length > 1) {
      crossPageIssues.push({
        issueType: 'duplicate_title',
        affectedUrl: pages[0]!.normalizedUrl,
        evidence: `${pages.length} pages share this title. First: ${pages[0]!.url}`,
        recommendation: 'Give each page a unique, descriptive title.',
      });
    }
  }
  for (const [, pages] of byDescription) {
    if (pages.length > 1) {
      crossPageIssues.push({
        issueType: 'duplicate_meta_description',
        affectedUrl: pages[0]!.normalizedUrl,
        evidence: `${pages.length} pages share this meta description. First: ${pages[0]!.url}`,
        recommendation: 'Write unique meta descriptions.',
      });
    }
  }
  for (const [, pages] of byContent) {
    if (pages.length > 1 && (pages[0]?.wordCount ?? 0) > 0) {
      crossPageIssues.push({
        issueType: 'duplicate_content_candidate',
        affectedUrl: pages[0]!.normalizedUrl,
        evidence: `${pages.length} pages have near-identical title/length signatures and need manual review.`,
        recommendation: 'Review these pages; consolidate or differentiate their content.',
      });
    }
  }

  const incoming = await deps.pipeline.links.countIncomingInternal(run.id);
  for (const page of crawled) {
    if (page.isIndexable === true && !incoming.has(page.normalizedUrl) && page.crawlDepth !== 0) {
      crossPageIssues.push({
        issueType: 'orphan_page',
        affectedUrl: page.normalizedUrl,
        evidence: 'No internal links point to this page.',
        recommendation: 'Link to the page from relevant pages, or remove it.',
      });
    }
  }

  await persistIssues(
    deps.pipeline,
    { orgId: job.orgId, projectId: job.projectId ?? '', auditId: run.id },
    crossPageIssues,
    null,
    now,
  );

  const issueCounts = await deps.pipeline.issues.countsBySeverity(run.id);
  const pageCounts = await deps.pipeline.pages.countByAudit(run.id);
  const completedAt = Math.floor(Date.now() / 1000);
  const startedAt = run.startedAt ?? completedAt;
  await deps.pipeline.runs.updateCounters(run.id, {
    status: 'completed',
    completedAt,
    durationMs: Math.max(0, (completedAt - startedAt) * 1000),
    totalIssues: issueCounts.total,
    criticalIssues: issueCounts.critical,
    highIssues: issueCounts.high,
    mediumIssues: issueCounts.medium,
    lowIssues: issueCounts.low,
    discoveredPages: pageCounts.total,
    crawledPages: pageCounts.crawled,
    failedPages: pageCounts.failed,
  });

  await enqueueStage(
    deps,
    { orgId: job.orgId, projectId: job.projectId ?? '' },
    SITE_AUDIT_JOB_TYPES.generateReport,
    { auditId: run.id, configId: p.configId },
    `site-audit-report:${run.id}`,
  );
}

// --- Stage 8: generate reports -----------------------------------------------------

export const AUDIT_REPORT_FORMATS = ['csv_issues', 'csv_pages', 'pdf', 'json'] as const;
export type AuditReportFormat = (typeof AUDIT_REPORT_FORMATS)[number];

export async function buildReportArtifact(
  deps: SiteAuditExecutorDeps,
  orgId: string,
  projectId: string,
  auditId: string,
  format: AuditReportFormat,
): Promise<{ body: string | ArrayBuffer; size: number; contentType: string }> {
  const run = await deps.pipeline.runs.findScoped(auditId, orgId, projectId);
  if (!run) throw new NotFoundError('Audit run not found');
  const pages = await deps.pipeline.pages.listByAudit(auditId, { limit: 500 });
  const issues = await deps.pipeline.issues.listByAudit(auditId, { limit: 1000 });

  if (format === 'csv_pages') {
    const header =
      'url,http_status,title,h1,canonical,indexable,word_count,response_time_ms,content_size,crawl_depth';
    const rows = pages.map((page) =>
      [
        page.url,
        page.httpStatus ?? '',
        page.title ?? '',
        page.h1 ?? '',
        page.canonicalUrl ?? '',
        page.isIndexable === null ? '' : page.isIndexable ? 'yes' : 'no',
        page.wordCount ?? '',
        page.responseTimeMs ?? '',
        page.contentSize ?? '',
        page.crawlDepth ?? '',
      ]
        .map(csvCell)
        .join(','),
    );
    const body = [header, ...rows].join('\n');
    return { body, size: body.length, contentType: 'text/csv' };
  }

  if (format === 'csv_issues') {
    const header = 'issue_type,category,severity,url,evidence,recommendation,status';
    const rows = issues.map((issueRow) =>
      [
        issueRow.issueType,
        issueRow.category,
        issueRow.severity,
        issueRow.pageId ? '' : issueRow.description,
        issueRow.evidence ?? '',
        issueRow.recommendation ?? '',
        issueRow.status,
      ]
        .map(csvCell)
        .join(','),
    );
    const body = [header, ...rows].join('\n');
    return { body, size: body.length, contentType: 'text/csv' };
  }

  if (format === 'json') {
    const body = JSON.stringify(
      {
        audit: { id: run.id, status: run.status, createdAt: run.createdAt },
        pages: pages.map((p) => ({
          url: p.url,
          httpStatus: p.httpStatus,
          title: p.title,
          isIndexable: p.isIndexable,
          wordCount: p.wordCount,
          crawlDepth: p.crawlDepth,
        })),
        issues: issues.map((i) => ({
          type: i.issueType,
          category: i.category,
          severity: i.severity,
          evidence: i.evidence,
          status: i.status,
        })),
      },
      null,
      2,
    );
    return { body, size: body.length, contentType: 'application/json' };
  }

  const pdf = buildPdf('Site Audit Report', [
    {
      heading: 'Summary',
      lines: [
        `Status: ${run.status}`,
        `Pages crawled: ${run.crawledPages} of ${run.discoveredPages}`,
        `Failed pages: ${run.failedPages}`,
        `Total issues: ${run.totalIssues} (critical: ${run.criticalIssues}, high: ${run.highIssues}, medium: ${run.mediumIssues}, low: ${run.lowIssues})`,
      ],
    },
    {
      heading: 'Top issues',
      lines: issues
        .slice(0, 20)
        .map((i) => `[${i.severity.toUpperCase()}] ${i.issueType}: ${i.evidence ?? ''}`),
    },
  ]);
  const ab = pdf.buffer.slice(pdf.byteOffset, pdf.byteOffset + pdf.byteLength) as ArrayBuffer;
  return { body: ab, size: pdf.byteLength, contentType: 'application/pdf' };
}

function csvCell(value: unknown): string {
  let v = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  if (/[",\n\r]/.test(v)) v = `"${v.replace(/"/g, '""')}"`;
  return v;
}

async function runGenerateReport(
  deps: SiteAuditExecutorDeps,
  payload: unknown,
  job: Job,
): Promise<void> {
  const p = requireStrings(payload, ['auditId', 'configId']);
  if (await isCanceled(deps, job, p.auditId)) return;
  const { run } = await loadScopedRun(deps, job, p);

  for (const format of AUDIT_REPORT_FORMATS) {
    const report = await deps.pipeline.reports.create({
      id: crypto.randomUUID(),
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      auditId: run.id,
      reportFormat: format,
    });
    try {
      const artifact = await buildReportArtifact(
        deps,
        job.orgId,
        job.projectId ?? '',
        run.id,
        format,
      );
      if (deps.storage) {
        const key = buildStorageKey(
          job.orgId,
          job.projectId ?? '',
          'site-audit-exports',
          `${report.id}.${format === 'pdf' ? 'pdf' : format === 'json' ? 'json' : 'csv'}`,
        );
        await deps.storage.put(key, artifact.body, artifact.contentType);
        await deps.pipeline.reports.markCompleted(report.id, key, artifact.size);
        await deps.pipeline.reports.completePending(run.id, job.orgId, format, key, artifact.size);
      } else {
        await deps.pipeline.reports.markCompleted(report.id, null, artifact.size);
        await deps.pipeline.reports.completePending(run.id, job.orgId, format, null, artifact.size);
      }
    } catch {
      await deps.pipeline.reports.markFailed(report.id);
      throw new ConflictError(`Report generation failed for ${format}`);
    }
  }
}

// --- Resumability safety net ------------------------------------------------------
//
// A run whose pipeline stalled (e.g. the analyze/check-links stage failed
// permanently) is re-kicked by the `site_audit.resume` cron task: pending
// pages are re-dispatched under a fresh idempotency-key suffix (previous
// jobs may be in a terminal state), or the pipeline advances to check-links
// when every page has been processed.

export async function resumeStalledAudits(
  deps: SiteAuditExecutorDeps,
  staleAfterSeconds = 900,
): Promise<number> {
  const running = await deps.pipeline.runs.listRunning();
  const now = Math.floor(Date.now() / 1000);
  let resumed = 0;

  for (const run of running) {
    if (!run.startedAt || now - run.startedAt < staleAfterSeconds) continue;
    const counts = await deps.pipeline.pages.countByAudit(run.id);
    if (counts.total === 0) continue;
    if (counts.crawled < counts.total) {
      const pending = await deps.pipeline.pages.listUncrawled(run.id, CRAWL_BATCH);
      for (const page of pending) {
        const { job, deduplicated } = await deps.pipeline.jobs.createJob({
          orgId: run.orgId,
          projectId: run.projectId,
          type: SITE_AUDIT_JOB_TYPES.crawlPage,
          payload: { auditId: run.id, configId: run.configId, pageId: page.id },
          idempotencyKey: `site-audit-crawl:${run.id}:${page.id}:r${now}`,
          maxAttempts: 3,
        });
        if (!deduplicated) await deps.pipeline.jobs.dispatch(job);
        resumed += 1;
      }
    } else {
      const { job, deduplicated } = await deps.pipeline.jobs.createJob({
        orgId: run.orgId,
        projectId: run.projectId,
        type: SITE_AUDIT_JOB_TYPES.checkLinks,
        payload: { auditId: run.id, configId: run.configId },
        idempotencyKey: `site-audit-links:${run.id}:r${now}`,
        maxAttempts: 3,
      });
      if (!deduplicated) await deps.pipeline.jobs.dispatch(job);
      resumed += 1;
    }
  }
  return resumed;
}

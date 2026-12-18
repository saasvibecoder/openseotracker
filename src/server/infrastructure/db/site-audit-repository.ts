import { and, asc, count, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import { nowSeconds } from '@/db/clock';
import {
  siteAuditConfigs,
  siteAuditIssues,
  siteAuditLinks,
  siteAuditPages,
  siteAuditReports,
  siteAuditRuns,
  siteAuditSitemaps,
  type SiteAuditConfig,
  type SiteAuditIssue,
  type SiteAuditLink,
  type SiteAuditPage,
  type SiteAuditReport,
  type SiteAuditRun,
  type SiteAuditSitemap,
} from '@/db/schema';

/** D1 persistence for the site-audit module (Phase 5). All reads are org-scoped. */

export interface NewSiteAuditConfig {
  id: string;
  orgId: string;
  projectId: string;
  name: string;
  targetUrl: string;
  normalizedDomain: string;
  crawlLimit: number;
  maxDepth: number;
  includeSubdomains: boolean;
  respectRobots: boolean;
  sitemapUrl: string | null;
  excludedPaths: string[];
  includedPaths: string[];
  crawlFrequency: 'manual' | 'daily' | 'weekly';
  createdBy: string;
}

export interface RunCounters {
  discoveredPages?: number;
  crawledPages?: number;
  failedPages?: number;
  totalIssues?: number;
  criticalIssues?: number;
  highIssues?: number;
  mediumIssues?: number;
  lowIssues?: number;
  status?: SiteAuditRun['status'];
  startedAt?: number | null;
  completedAt?: number | null;
  durationMs?: number | null;
  errorMessage?: string | null;
}

export class SiteAuditConfigRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewSiteAuditConfig): Promise<SiteAuditConfig> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(siteAuditConfigs)
      .values({ ...input, status: 'active', createdAt: now, updatedAt: now })
      .returning();
    if (!row) throw new Error('Failed to create audit configuration');
    return row;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<SiteAuditConfig | null> {
    const [row] = await this.db
      .select()
      .from(siteAuditConfigs)
      .where(and(eq(siteAuditConfigs.id, id), eq(siteAuditConfigs.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByOrg(orgId: string, projectId?: string): Promise<SiteAuditConfig[]> {
    const where = projectId
      ? and(eq(siteAuditConfigs.orgId, orgId), eq(siteAuditConfigs.projectId, projectId))
      : eq(siteAuditConfigs.orgId, orgId);
    return this.db
      .select()
      .from(siteAuditConfigs)
      .where(where)
      .orderBy(desc(siteAuditConfigs.createdAt));
  }

  async update(
    orgId: string,
    id: string,
    patch: Partial<NewSiteAuditConfig> & { status?: 'active' | 'paused' },
  ): Promise<SiteAuditConfig | null> {
    const [row] = await this.db
      .update(siteAuditConfigs)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(siteAuditConfigs.id, id), eq(siteAuditConfigs.orgId, orgId)))
      .returning();
    return row ?? null;
  }

  async delete(orgId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(siteAuditConfigs)
      .where(and(eq(siteAuditConfigs.id, id), eq(siteAuditConfigs.orgId, orgId)))
      .returning({ id: siteAuditConfigs.id });
    return rows.length > 0;
  }
}

export class SiteAuditRunRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    projectId: string;
    configId: string;
  }): Promise<SiteAuditRun> {
    const [row] = await this.db
      .insert(siteAuditRuns)
      .values({
        ...input,
        status: 'pending',
        discoveredPages: 0,
        crawledPages: 0,
        failedPages: 0,
        totalIssues: 0,
        criticalIssues: 0,
        highIssues: 0,
        mediumIssues: 0,
        lowIssues: 0,
        createdAt: nowSeconds(),
      })
      .returning();
    if (!row) throw new Error('Failed to create audit run');
    return row;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<SiteAuditRun | null> {
    const [row] = await this.db
      .select()
      .from(siteAuditRuns)
      .where(and(eq(siteAuditRuns.id, id), eq(siteAuditRuns.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async findScoped(
    auditId: string,
    orgId: string,
    projectId: string,
  ): Promise<SiteAuditRun | null> {
    const [row] = await this.db
      .select()
      .from(siteAuditRuns)
      .where(
        and(
          eq(siteAuditRuns.id, auditId),
          eq(siteAuditRuns.orgId, orgId),
          eq(siteAuditRuns.projectId, projectId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listByConfig(configId: string, orgId: string): Promise<SiteAuditRun[]> {
    return this.db
      .select()
      .from(siteAuditRuns)
      .where(and(eq(siteAuditRuns.configId, configId), eq(siteAuditRuns.orgId, orgId)))
      .orderBy(desc(siteAuditRuns.createdAt));
  }

  async listRunning(): Promise<SiteAuditRun[]> {
    return this.db.select().from(siteAuditRuns).where(eq(siteAuditRuns.status, 'running'));
  }

  async updateCounters(id: string, patch: RunCounters): Promise<SiteAuditRun | null> {
    const [row] = await this.db
      .update(siteAuditRuns)
      .set(patch)
      .where(eq(siteAuditRuns.id, id))
      .returning();
    return row ?? null;
  }

  async latestCompletedBefore(
    configId: string,
    orgId: string,
    auditId: string,
  ): Promise<SiteAuditRun | null> {
    const [row] = await this.db
      .select()
      .from(siteAuditRuns)
      .where(
        and(
          eq(siteAuditRuns.configId, configId),
          eq(siteAuditRuns.orgId, orgId),
          eq(siteAuditRuns.status, 'completed'),
          ne(siteAuditRuns.id, auditId),
        ),
      )
      .orderBy(desc(siteAuditRuns.completedAt))
      .limit(1);
    return row ?? null;
  }
}

export interface NewSiteAuditPage {
  id: string;
  orgId: string;
  projectId: string;
  auditId: string;
  url: string;
  normalizedUrl: string;
  parentUrl?: string | null;
  crawlDepth: number;
  discoveredFrom?: string | null;
}

export type PageObservationPatch = Partial<{
  httpStatus: number | null;
  contentType: string | null;
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  canonicalUrl: string | null;
  robotsDirectives: string[] | null;
  wordCount: number | null;
  responseTimeMs: number | null;
  contentSize: number | null;
  isIndexable: boolean | null;
  crawledAt: number;
}>;

export class SiteAuditPageRepository {
  constructor(private readonly db: Database) {}

  /** Insert-or-skip frontier entry. Returns the new row id, or null when it already existed. */
  async upsertFrontierEntry(input: NewSiteAuditPage): Promise<string | null> {
    const rows = await this.db
      .insert(siteAuditPages)
      .values({
        id: input.id,
        orgId: input.orgId,
        projectId: input.projectId,
        auditId: input.auditId,
        url: input.url,
        normalizedUrl: input.normalizedUrl,
        parentUrl: input.parentUrl ?? null,
        crawlDepth: input.crawlDepth,
        discoveredFrom: input.discoveredFrom ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: siteAuditPages.id });
    return rows[0]?.id ?? null;
  }

  async findByNormalizedUrl(auditId: string, normalizedUrl: string): Promise<SiteAuditPage | null> {
    const [row] = await this.db
      .select()
      .from(siteAuditPages)
      .where(
        and(eq(siteAuditPages.auditId, auditId), eq(siteAuditPages.normalizedUrl, normalizedUrl)),
      )
      .limit(1);
    return row ?? null;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<SiteAuditPage | null> {
    const [row] = await this.db
      .select()
      .from(siteAuditPages)
      .where(and(eq(siteAuditPages.id, id), eq(siteAuditPages.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByAudit(
    auditId: string,
    options: {
      limit?: number | undefined;
      offset?: number | undefined;
      status?: 'crawled' | 'uncrawled' | undefined;
    } = {},
  ): Promise<SiteAuditPage[]> {
    const conditions = [eq(siteAuditPages.auditId, auditId)];
    if (options.status === 'crawled') conditions.push(sql`${siteAuditPages.crawledAt} IS NOT NULL`);
    if (options.status === 'uncrawled') conditions.push(isNull(siteAuditPages.crawledAt));
    const rows = await this.db
      .select()
      .from(siteAuditPages)
      .where(and(...conditions))
      .orderBy(asc(siteAuditPages.url))
      .limit(Math.min(options.limit ?? 50, 500))
      .offset(options.offset ?? 0);
    return rows;
  }

  async listUncrawled(auditId: string, limit: number): Promise<SiteAuditPage[]> {
    return this.db
      .select()
      .from(siteAuditPages)
      .where(and(eq(siteAuditPages.auditId, auditId), isNull(siteAuditPages.crawledAt)))
      .orderBy(asc(siteAuditPages.crawlDepth), asc(siteAuditPages.url))
      .limit(limit);
  }

  async countByAudit(auditId: string): Promise<{ total: number; crawled: number; failed: number }> {
    const [row] = await this.db
      .select({
        total: count(),
        crawled: sql<number>`count(*) filter (where ${siteAuditPages.crawledAt} is not null)`,
        failed: sql<number>`count(*) filter (where ${siteAuditPages.httpStatus} is not null and ${siteAuditPages.httpStatus} >= 400)`,
      })
      .from(siteAuditPages)
      .where(eq(siteAuditPages.auditId, auditId));
    return { total: row?.total ?? 0, crawled: row?.crawled ?? 0, failed: row?.failed ?? 0 };
  }

  async recordObservation(id: string, patch: PageObservationPatch): Promise<SiteAuditPage | null> {
    const [row] = await this.db
      .update(siteAuditPages)
      .set(patch)
      .where(eq(siteAuditPages.id, id))
      .returning();
    return row ?? null;
  }

  async countIndexable(auditId: string): Promise<{ indexable: number; nonIndexable: number }> {
    const [row] = await this.db
      .select({
        indexable: sql<number>`count(*) filter (where ${siteAuditPages.isIndexable} = 1)`,
        nonIndexable: sql<number>`count(*) filter (where ${siteAuditPages.isIndexable} = 0)`,
      })
      .from(siteAuditPages)
      .where(
        and(eq(siteAuditPages.auditId, auditId), sql`${siteAuditPages.crawledAt} IS NOT NULL`),
      );
    return { indexable: row?.indexable ?? 0, nonIndexable: row?.nonIndexable ?? 0 };
  }

  async listCrawledWithTitles(auditId: string): Promise<SiteAuditPage[]> {
    return this.db
      .select()
      .from(siteAuditPages)
      .where(and(eq(siteAuditPages.auditId, auditId), sql`${siteAuditPages.crawledAt} IS NOT NULL`))
      .limit(5000);
  }
}

export type IssueInsert = {
  id: string;
  orgId: string;
  projectId: string;
  auditId: string;
  pageId: string | null;
  issueType: string;
  category: SiteAuditIssue['category'];
  severity: SiteAuditIssue['severity'];
  title: string;
  description: string;
  evidence: string | null;
  recommendation: string | null;
  fingerprint: string;
  firstDetectedAt: number;
  lastDetectedAt: number;
};

export class SiteAuditIssueRepository {
  constructor(private readonly db: Database) {}

  /** Idempotent insert: re-detection of the same fingerprint only bumps lastDetectedAt. */
  async recordIssue(insert: IssueInsert): Promise<{ created: boolean }> {
    const existing = await this.findByFingerprint(insert.auditId, insert.fingerprint);
    if (existing) {
      await this.db
        .update(siteAuditIssues)
        .set({ lastDetectedAt: insert.lastDetectedAt, updatedAt: nowSeconds() })
        .where(eq(siteAuditIssues.id, existing.id));
      return { created: false };
    }
    const rows = await this.db
      .insert(siteAuditIssues)
      .values({ ...insert, status: 'open', createdAt: nowSeconds(), updatedAt: nowSeconds() })
      .onConflictDoNothing()
      .returning({ id: siteAuditIssues.id });
    return { created: rows.length > 0 };
  }

  async findByFingerprint(auditId: string, fingerprint: string): Promise<SiteAuditIssue | null> {
    const [row] = await this.db
      .select()
      .from(siteAuditIssues)
      .where(
        and(eq(siteAuditIssues.auditId, auditId), eq(siteAuditIssues.fingerprint, fingerprint)),
      )
      .limit(1);
    return row ?? null;
  }

  async listByAudit(
    auditId: string,
    options: {
      limit?: number | undefined;
      offset?: number | undefined;
      severity?: string | undefined;
      category?: string | undefined;
      status?: string | undefined;
    } = {},
  ): Promise<SiteAuditIssue[]> {
    const conditions = [eq(siteAuditIssues.auditId, auditId)];
    if (options.severity)
      conditions.push(eq(siteAuditIssues.severity, options.severity as SiteAuditIssue['severity']));
    if (options.category)
      conditions.push(eq(siteAuditIssues.category, options.category as SiteAuditIssue['category']));
    if (options.status)
      conditions.push(eq(siteAuditIssues.status, options.status as SiteAuditIssue['status']));
    return this.db
      .select()
      .from(siteAuditIssues)
      .where(and(...conditions))
      .orderBy(asc(siteAuditIssues.severity), asc(siteAuditIssues.issueType))
      .limit(Math.min(options.limit ?? 50, 500))
      .offset(options.offset ?? 0);
  }

  async findByIdInOrg(orgId: string, id: string): Promise<SiteAuditIssue | null> {
    const [row] = await this.db
      .select()
      .from(siteAuditIssues)
      .where(and(eq(siteAuditIssues.id, id), eq(siteAuditIssues.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async updateStatus(
    orgId: string,
    id: string,
    patch: {
      status?: SiteAuditIssue['status'] | undefined;
      internalNotes?: string | null | undefined;
    },
  ): Promise<SiteAuditIssue | null> {
    const [row] = await this.db
      .update(siteAuditIssues)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(siteAuditIssues.id, id), eq(siteAuditIssues.orgId, orgId)))
      .returning();
    return row ?? null;
  }

  async countsBySeverity(
    auditId: string,
  ): Promise<{ total: number; critical: number; high: number; medium: number; low: number }> {
    const [row] = await this.db
      .select({
        total: count(),
        critical: sql<number>`count(*) filter (where ${siteAuditIssues.severity} = 'critical')`,
        high: sql<number>`count(*) filter (where ${siteAuditIssues.severity} = 'high')`,
        medium: sql<number>`count(*) filter (where ${siteAuditIssues.severity} = 'medium')`,
        low: sql<number>`count(*) filter (where ${siteAuditIssues.severity} = 'low')`,
      })
      .from(siteAuditIssues)
      .where(eq(siteAuditIssues.auditId, auditId));
    return {
      total: row?.total ?? 0,
      critical: row?.critical ?? 0,
      high: row?.high ?? 0,
      medium: row?.medium ?? 0,
      low: row?.low ?? 0,
    };
  }

  async listByFingerprints(auditId: string, fingerprints: string[]): Promise<SiteAuditIssue[]> {
    if (fingerprints.length === 0) return [];
    return this.db
      .select()
      .from(siteAuditIssues)
      .where(
        and(
          eq(siteAuditIssues.auditId, auditId),
          inArray(siteAuditIssues.fingerprint, fingerprints),
        ),
      );
  }
}

export class SiteAuditLinkRepository {
  constructor(private readonly db: Database) {}

  async insertMany(
    links: (Omit<SiteAuditLink, 'createdAt'> & { createdAt?: number })[],
  ): Promise<number> {
    if (links.length === 0) return 0;
    const now = nowSeconds();
    const rows = await this.db
      .insert(siteAuditLinks)
      .values(links.map((l) => ({ ...l, createdAt: l.createdAt ?? now })))
      .onConflictDoNothing()
      .returning({ id: siteAuditLinks.id });
    return rows.length;
  }

  async listByAudit(
    auditId: string,
    options: {
      limit?: number | undefined;
      offset?: number | undefined;
      type?: 'internal' | 'external' | undefined;
    } = {},
  ): Promise<SiteAuditLink[]> {
    const conditions = [eq(siteAuditLinks.auditId, auditId)];
    if (options.type) conditions.push(eq(siteAuditLinks.linkType, options.type));
    return this.db
      .select()
      .from(siteAuditLinks)
      .where(and(...conditions))
      .orderBy(asc(siteAuditLinks.destinationUrl))
      .limit(Math.min(options.limit ?? 50, 500))
      .offset(options.offset ?? 0);
  }

  async listUnverifiedInternal(auditId: string, limit: number): Promise<SiteAuditLink[]> {
    return this.db
      .select()
      .from(siteAuditLinks)
      .where(
        and(
          eq(siteAuditLinks.auditId, auditId),
          eq(siteAuditLinks.linkType, 'internal'),
          isNull(siteAuditLinks.httpStatus),
        ),
      )
      .limit(limit);
  }

  async updateStatus(
    id: string,
    httpStatus: number,
    destinationPageId: string | null,
  ): Promise<void> {
    await this.db
      .update(siteAuditLinks)
      .set({ httpStatus, destinationPageId: destinationPageId ?? undefined })
      .where(eq(siteAuditLinks.id, id));
  }

  async countIncomingInternal(auditId: string): Promise<Map<string, number>> {
    const rows = await this.db
      .select({ dest: siteAuditLinks.destinationUrl, links: count() })
      .from(siteAuditLinks)
      .where(and(eq(siteAuditLinks.auditId, auditId), eq(siteAuditLinks.linkType, 'internal')))
      .groupBy(siteAuditLinks.destinationUrl);
    return new Map(rows.map((r) => [r.dest, r.links]));
  }
}

export class SiteAuditSitemapRepository {
  constructor(private readonly db: Database) {}

  async record(input: {
    id: string;
    orgId: string;
    projectId: string;
    auditId: string;
    sitemapUrl: string;
    sitemapType: SiteAuditSitemap['sitemapType'];
    status: SiteAuditSitemap['status'];
    discoveredUrls: number;
    validUrls: number;
    errorMessage: string | null;
  }): Promise<SiteAuditSitemap> {
    const [row] = await this.db
      .insert(siteAuditSitemaps)
      .values({ ...input, retrievedAt: nowSeconds() })
      .onConflictDoNothing()
      .returning();
    if (row) return row;
    const [existing] = await this.db
      .select()
      .from(siteAuditSitemaps)
      .where(
        and(
          eq(siteAuditSitemaps.auditId, input.auditId),
          eq(siteAuditSitemaps.sitemapUrl, input.sitemapUrl),
        ),
      )
      .limit(1);
    return existing!;
  }

  async listByAudit(auditId: string): Promise<SiteAuditSitemap[]> {
    return this.db.select().from(siteAuditSitemaps).where(eq(siteAuditSitemaps.auditId, auditId));
  }
}

export class SiteAuditReportRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    projectId: string;
    auditId: string;
    reportFormat: SiteAuditReport['reportFormat'];
  }): Promise<SiteAuditReport> {
    const [row] = await this.db
      .insert(siteAuditReports)
      .values({ ...input, status: 'pending', createdAt: nowSeconds() })
      .returning();
    if (!row) throw new Error('Failed to create report row');
    return row;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<SiteAuditReport | null> {
    const [row] = await this.db
      .select()
      .from(siteAuditReports)
      .where(and(eq(siteAuditReports.id, id), eq(siteAuditReports.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async markCompleted(
    id: string,
    storageKey: string | null,
    fileSize: number,
  ): Promise<SiteAuditReport | null> {
    const [row] = await this.db
      .update(siteAuditReports)
      .set({ status: 'completed', storageKey, fileSize, generatedAt: nowSeconds() })
      .where(eq(siteAuditReports.id, id))
      .returning();
    return row ?? null;
  }

  /** Completes every still-pending report of this audit+format (e.g. user-requested exports). */
  async completePending(
    auditId: string,
    orgId: string,
    format: SiteAuditReport['reportFormat'],
    storageKey: string | null,
    fileSize: number,
  ): Promise<void> {
    await this.db
      .update(siteAuditReports)
      .set({ status: 'completed', storageKey, fileSize, generatedAt: nowSeconds() })
      .where(
        and(
          eq(siteAuditReports.auditId, auditId),
          eq(siteAuditReports.orgId, orgId),
          eq(siteAuditReports.reportFormat, format),
          eq(siteAuditReports.status, 'pending'),
        ),
      );
  }

  async markFailed(id: string): Promise<void> {
    await this.db
      .update(siteAuditReports)
      .set({ status: 'failed', generatedAt: nowSeconds() })
      .where(eq(siteAuditReports.id, id));
  }

  async listByAudit(auditId: string, orgId: string): Promise<SiteAuditReport[]> {
    return this.db
      .select()
      .from(siteAuditReports)
      .where(and(eq(siteAuditReports.auditId, auditId), eq(siteAuditReports.orgId, orgId)))
      .orderBy(desc(siteAuditReports.createdAt));
  }
}

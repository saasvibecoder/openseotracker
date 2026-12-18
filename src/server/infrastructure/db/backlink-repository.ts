import { and, desc, eq, gte, ilike, inArray, lte, or, sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import { nowSeconds } from '@/db/clock';
import {
  anchorTextSnapshots,
  backlinkProviderHistory,
  backlinkAlertEvents,
  backlinkAlertRules,
  backlinkAnalysisRuns,
  backlinkCompetitorProfiles,
  backlinkConfigs,
  backlinkExports,
  backlinkGapSnapshots,
  backlinkOpportunities,
  backlinkSummarySnapshots,
  backlinkTrackingSchedules,
  backlinks,
  referringDomains,
  type AnchorTextSnapshot,
  type Backlink,
  type BacklinkAlertEvent,
  type BacklinkAlertRule,
  type BacklinkAnalysisRun,
  type BacklinkCompetitorProfile,
  type BacklinkConfig,
  type BacklinkExport,
  type BacklinkGapSnapshot,
  type BacklinkOpportunity,
  type BacklinkProviderHistory,
  type BacklinkSummarySnapshot,
  type BacklinkTrackingSchedule,
  type ReferringDomain,
} from '@/db/schema';
export interface NewBacklinkRecord {
  id: string;
  orgId: string;
  projectId: string;
  configId: string;
  runId: string;
  dedupKey: string;
  sourceUrl: string;
  sourceDomain: string;
  targetUrl: string;
  anchorText: string | null;
  linkType: string | null;
  linkAttributes: Record<string, unknown> | null;
  dofollow: boolean | null;
  backlinkRank: number | null;
  pageFromRank: number | null;
  domainFromRank: number | null;
  spamScore: number | null;
  semanticLocation: string | null;
  isNew: boolean | null;
  isLost: boolean | null;
  isBroken: boolean | null;
  firstSeen: string | null;
  lastSeen: string | null;
  providerData: Record<string, unknown> | null;
  observedAt: number;
}

/** D1 persistence for the backlink-analysis module. All reads are org-scoped. */

export interface NewBacklinkConfig {
  id: string;
  orgId: string;
  projectId: string;
  userId: string;
  name: string;
  targetDomain: string;
  normalizedDomain: string;
  targetType: 'domain' | 'subdomain' | 'page';
  domainMatchingMode: 'exact' | 'subdomain';
  includeSubdomains: boolean;
  includeIndirectLinks: boolean;
  backlinkStatusType: 'all' | 'live' | 'lost';
  frequency: 'daily' | 'weekly' | 'manual';
  maxBacklinks: number;
  maxReferringDomains: number;
  maxAnchors: number;
  nextRunAt: number | null;
}

export class BacklinkConfigRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewBacklinkConfig): Promise<BacklinkConfig> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(backlinkConfigs)
      .values({
        id: input.id,
        orgId: input.orgId,
        projectId: input.projectId,
        userId: input.userId,
        name: input.name,
        targetDomain: input.targetDomain,
        normalizedDomain: input.normalizedDomain,
        targetType: input.targetType,
        domainMatchingMode: input.domainMatchingMode,
        includeSubdomains: input.includeSubdomains,
        includeIndirectLinks: input.includeIndirectLinks,
        backlinkStatusType: input.backlinkStatusType,
        frequency: input.frequency,
        maxBacklinks: input.maxBacklinks,
        maxReferringDomains: input.maxReferringDomains,
        maxAnchors: input.maxAnchors,
        status: 'active',
        nextRunAt: input.nextRunAt,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return row!;
  }

  async findByIdInOrg(id: string, orgId: string): Promise<BacklinkConfig | null> {
    const [row] = await this.db
      .select()
      .from(backlinkConfigs)
      .where(and(eq(backlinkConfigs.id, id), eq(backlinkConfigs.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByProject(orgId: string, projectId: string): Promise<BacklinkConfig[]> {
    return this.db
      .select()
      .from(backlinkConfigs)
      .where(and(eq(backlinkConfigs.orgId, orgId), eq(backlinkConfigs.projectId, projectId)))
      .orderBy(desc(backlinkConfigs.createdAt));
  }

  async update(
    id: string,
    orgId: string,
    patch: Partial<
      Pick<
        BacklinkConfig,
        | 'name'
        | 'frequency'
        | 'maxBacklinks'
        | 'maxReferringDomains'
        | 'maxAnchors'
        | 'includeSubdomains'
        | 'includeIndirectLinks'
        | 'backlinkStatusType'
        | 'status'
        | 'nextRunAt'
      >
    >,
  ): Promise<void> {
    await this.db
      .update(backlinkConfigs)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(backlinkConfigs.id, id), eq(backlinkConfigs.orgId, orgId)));
  }

  async delete(id: string, orgId: string): Promise<void> {
    await this.db
      .delete(backlinkConfigs)
      .where(and(eq(backlinkConfigs.id, id), eq(backlinkConfigs.orgId, orgId)));
  }

  async listDue(now: number): Promise<BacklinkConfig[]> {
    return this.db
      .select()
      .from(backlinkConfigs)
      .where(
        and(
          eq(backlinkConfigs.status, 'active'),
          sql`${backlinkConfigs.frequency} <> 'manual'`,
          sql`${backlinkConfigs.nextRunAt} is not null`,
          lte(backlinkConfigs.nextRunAt, now),
        ),
      );
  }
}

export class BacklinkRunRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    projectId: string;
    configId: string;
    targetDomain: string;
    runType: BacklinkAnalysisRun['runType'];
  }): Promise<BacklinkAnalysisRun> {
    const [row] = await this.db
      .insert(backlinkAnalysisRuns)
      .values({
        id: input.id,
        orgId: input.orgId,
        projectId: input.projectId,
        configId: input.configId,
        targetDomain: input.targetDomain,
        runType: input.runType,
        status: 'pending',
        provider: 'dataforseo',
        createdAt: nowSeconds(),
      })
      .returning();
    return row!;
  }

  async markRunning(id: string): Promise<void> {
    await this.db
      .update(backlinkAnalysisRuns)
      .set({ status: 'running', startedAt: nowSeconds() })
      .where(eq(backlinkAnalysisRuns.id, id));
  }

  async markCompleted(id: string, providerTaskId: string | null): Promise<void> {
    await this.db
      .update(backlinkAnalysisRuns)
      .set({
        status: 'completed',
        completedAt: nowSeconds(),
        providerTaskId,
        errorCode: null,
        errorMessage: null,
      })
      .where(eq(backlinkAnalysisRuns.id, id));
  }

  async markFailed(id: string, errorCode: string, errorMessage: string): Promise<void> {
    await this.db
      .update(backlinkAnalysisRuns)
      .set({ status: 'failed', completedAt: nowSeconds(), errorCode, errorMessage })
      .where(eq(backlinkAnalysisRuns.id, id));
  }

  async findByIdInOrg(id: string, orgId: string): Promise<BacklinkAnalysisRun | null> {
    const [row] = await this.db
      .select()
      .from(backlinkAnalysisRuns)
      .where(and(eq(backlinkAnalysisRuns.id, id), eq(backlinkAnalysisRuns.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByConfig(configId: string, limit = 50): Promise<BacklinkAnalysisRun[]> {
    return this.db
      .select()
      .from(backlinkAnalysisRuns)
      .where(eq(backlinkAnalysisRuns.configId, configId))
      .orderBy(desc(backlinkAnalysisRuns.createdAt))
      .limit(limit);
  }
}

export class BacklinkSummaryRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    projectId: string;
    configId: string;
    runId: string;
    observedAt: number;
    metrics: Omit<
      BacklinkSummarySnapshot,
      'id' | 'orgId' | 'projectId' | 'configId' | 'runId' | 'observedAt' | 'createdAt'
    >;
  }): Promise<BacklinkSummarySnapshot> {
    const [row] = await this.db
      .insert(backlinkSummarySnapshots)
      .values({
        id: input.id,
        orgId: input.orgId,
        projectId: input.projectId,
        configId: input.configId,
        runId: input.runId,
        observedAt: input.observedAt,
        ...input.metrics,
        createdAt: nowSeconds(),
      })
      .returning();
    return row!;
  }

  async listByConfig(configId: string, limit = 200): Promise<BacklinkSummarySnapshot[]> {
    return this.db
      .select()
      .from(backlinkSummarySnapshots)
      .where(eq(backlinkSummarySnapshots.configId, configId))
      .orderBy(desc(backlinkSummarySnapshots.observedAt))
      .limit(limit);
  }

  async latest(configId: string): Promise<BacklinkSummarySnapshot | null> {
    const [row] = await this.db
      .select()
      .from(backlinkSummarySnapshots)
      .where(eq(backlinkSummarySnapshots.configId, configId))
      .orderBy(desc(backlinkSummarySnapshots.observedAt))
      .limit(1);
    return row ?? null;
  }

  async previousBefore(
    configId: string,
    observedAt: number,
  ): Promise<BacklinkSummarySnapshot | null> {
    const [row] = await this.db
      .select()
      .from(backlinkSummarySnapshots)
      .where(
        and(
          eq(backlinkSummarySnapshots.configId, configId),
          lte(backlinkSummarySnapshots.observedAt, observedAt - 1),
        ),
      )
      .orderBy(desc(backlinkSummarySnapshots.observedAt))
      .limit(1);
    return row ?? null;
  }
}

export class BacklinkRecordRepository {
  constructor(private readonly db: Database) {}

  async insertMany(rows: NewBacklinkRecord[]): Promise<{ inserted: number }> {
    if (rows.length === 0) return { inserted: 0 };
    const result = await this.db
      .insert(backlinks)
      .values(
        rows.map((row) => ({
          ...row,
          createdAt: nowSeconds(),
          updatedAt: nowSeconds(),
        })),
      )
      .onConflictDoNothing()
      .returning({ id: backlinks.id });
    return { inserted: result.length };
  }

  async listByConfig(
    configId: string,
    options: {
      status?: 'new' | 'lost' | 'broken' | undefined;
      search?: string | undefined;
      dofollow?: boolean | undefined;
      minRank?: number | undefined;
      limit?: number | undefined;
      offset?: number | undefined;
      orderBy?: 'observed' | 'rank' | 'spam' | undefined;
    },
  ): Promise<{ items: Backlink[]; total: number }> {
    const conditions = [eq(backlinks.configId, configId)];
    if (options.status === 'new') conditions.push(eq(backlinks.isNew, true));
    if (options.status === 'lost') conditions.push(eq(backlinks.isLost, true));
    if (options.status === 'broken') conditions.push(eq(backlinks.isBroken, true));
    if (options.dofollow !== undefined) {
      conditions.push(eq(backlinks.dofollow, options.dofollow));
    }
    if (options.minRank !== undefined) {
      conditions.push(gte(backlinks.backlinkRank, options.minRank));
    }
    if (options.search) {
      const pattern = `%${options.search.toLowerCase()}%`;
      const searchCondition = or(
        ilike(backlinks.sourceUrl, pattern),
        ilike(backlinks.anchorText, pattern),
      );
      if (searchCondition) conditions.push(searchCondition);
    }
    const where = and(...conditions);
    const order =
      options.orderBy === 'rank'
        ? desc(backlinks.backlinkRank)
        : options.orderBy === 'spam'
          ? desc(backlinks.spamScore)
          : desc(backlinks.observedAt);
    const items = await this.db
      .select()
      .from(backlinks)
      .where(where)
      .orderBy(order)
      .limit(options.limit ?? 50)
      .offset(options.offset ?? 0);
    const [countRow] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(backlinks)
      .where(where);
    return { items, total: Number(countRow?.count ?? 0) };
  }

  /** Distinct source domains observed linking to the target. */
  async sourceDomains(configId: string, limit = 5000): Promise<Set<string>> {
    const rows = await this.db
      .selectDistinct({ domain: backlinks.sourceDomain })
      .from(backlinks)
      .where(eq(backlinks.configId, configId))
      .limit(limit);
    return new Set(rows.map((row) => row.domain));
  }

  async latestByRun(configId: string): Promise<Backlink[]> {
    return this.db
      .select()
      .from(backlinks)
      .where(eq(backlinks.configId, configId))
      .orderBy(desc(backlinks.observedAt))
      .limit(1000);
  }

  async listByRunIds(runIds: string[], limit = 1000): Promise<Backlink[]> {
    if (runIds.length === 0) return [];
    return this.db.select().from(backlinks).where(inArray(backlinks.runId, runIds)).limit(limit);
  }
}

export class ReferringDomainRepository {
  constructor(private readonly db: Database) {}

  async insertMany(
    rows: Omit<ReferringDomain, 'id' | 'createdAt' | 'updatedAt'>[],
  ): Promise<{ inserted: number }> {
    if (rows.length === 0) return { inserted: 0 };
    const now = nowSeconds();
    const result = await this.db
      .insert(referringDomains)
      .values(
        rows.map((row) => ({
          ...row,
          id: crypto.randomUUID(),
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: referringDomains.id });
    return { inserted: result.length };
  }

  async listByConfig(
    configId: string,
    options: {
      search?: string | undefined;
      minRank?: number | undefined;
      limit?: number | undefined;
      offset?: number | undefined;
      orderBy?: 'rank' | 'backlinks' | 'observed' | undefined;
    } = {},
  ): Promise<{ items: ReferringDomain[]; total: number }> {
    const conditions = [eq(referringDomains.configId, configId)];
    if (options.search) {
      const pattern = `%${options.search.toLowerCase()}%`;
      const searchCondition = ilike(referringDomains.normalizedDomain, pattern);
      if (searchCondition) conditions.push(searchCondition);
    }
    if (options.minRank !== undefined) {
      conditions.push(gte(referringDomains.domainRank, options.minRank));
    }
    const where = and(...conditions);
    const order =
      options.orderBy === 'backlinks'
        ? desc(referringDomains.backlinksCount)
        : options.orderBy === 'observed'
          ? desc(referringDomains.observedAt)
          : desc(referringDomains.domainRank);
    const items = await this.db
      .select()
      .from(referringDomains)
      .where(where)
      .orderBy(order)
      .limit(options.limit ?? 50)
      .offset(options.offset ?? 0);
    const [countRow] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(referringDomains)
      .where(where);
    return { items, total: Number(countRow?.count ?? 0) };
  }
}

export class AnchorTextRepository {
  constructor(private readonly db: Database) {}

  async insertMany(
    rows: Omit<AnchorTextSnapshot, 'id' | 'createdAt'>[],
  ): Promise<{ inserted: number }> {
    if (rows.length === 0) return { inserted: 0 };
    const result = await this.db
      .insert(anchorTextSnapshots)
      .values(rows.map((row) => ({ ...row, id: crypto.randomUUID(), createdAt: nowSeconds() })))
      .onConflictDoNothing()
      .returning({ id: anchorTextSnapshots.id });
    return { inserted: result.length };
  }

  async listByConfig(configId: string, limit = 200): Promise<AnchorTextSnapshot[]> {
    return this.db
      .select()
      .from(anchorTextSnapshots)
      .where(eq(anchorTextSnapshots.configId, configId))
      .orderBy(desc(anchorTextSnapshots.observedAt))
      .limit(limit);
  }
}

export class BacklinkCompetitorRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    projectId: string;
    configId: string;
    competitorId: string | null;
    domain: string;
    normalizedDomain: string;
    discoverySource: 'manual' | 'provider_discovery' | 'rank_tracking';
    classification: 'direct' | 'intersecting' | 'monitoring';
    summary: Record<string, unknown> | null;
  }): Promise<BacklinkCompetitorProfile | null> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(backlinkCompetitorProfiles)
      .values({
        id: input.id,
        orgId: input.orgId,
        projectId: input.projectId,
        configId: input.configId,
        competitorId: input.competitorId,
        domain: input.domain,
        normalizedDomain: input.normalizedDomain,
        discoverySource: input.discoverySource,
        classification: input.classification,
        summary: input.summary,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async findByIdInOrg(id: string, orgId: string): Promise<BacklinkCompetitorProfile | null> {
    const [row] = await this.db
      .select()
      .from(backlinkCompetitorProfiles)
      .where(
        and(eq(backlinkCompetitorProfiles.id, id), eq(backlinkCompetitorProfiles.orgId, orgId)),
      )
      .limit(1);
    return row ?? null;
  }

  async listByConfig(configId: string): Promise<BacklinkCompetitorProfile[]> {
    return this.db
      .select()
      .from(backlinkCompetitorProfiles)
      .where(eq(backlinkCompetitorProfiles.configId, configId))
      .orderBy(desc(backlinkCompetitorProfiles.createdAt));
  }

  async update(
    id: string,
    orgId: string,
    patch: Partial<
      Pick<BacklinkCompetitorProfile, 'status' | 'classification' | 'summary' | 'competitorId'>
    >,
  ): Promise<void> {
    await this.db
      .update(backlinkCompetitorProfiles)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(
        and(eq(backlinkCompetitorProfiles.id, id), eq(backlinkCompetitorProfiles.orgId, orgId)),
      );
  }

  async delete(id: string, orgId: string): Promise<void> {
    await this.db
      .delete(backlinkCompetitorProfiles)
      .where(
        and(eq(backlinkCompetitorProfiles.id, id), eq(backlinkCompetitorProfiles.orgId, orgId)),
      );
  }
}

export class BacklinkGapRepository {
  constructor(private readonly db: Database) {}

  async insertMany(
    rows: Omit<BacklinkGapSnapshot, 'id' | 'createdAt'>[],
  ): Promise<{ inserted: number }> {
    if (rows.length === 0) return { inserted: 0 };
    const result = await this.db
      .insert(backlinkGapSnapshots)
      .values(rows.map((row) => ({ ...row, id: crypto.randomUUID(), createdAt: nowSeconds() })))
      .onConflictDoNothing()
      .returning({ id: backlinkGapSnapshots.id });
    return { inserted: result.length };
  }

  async listByConfig(
    configId: string,
    options: { limit?: number | undefined; offset?: number | undefined } = {},
  ): Promise<{ items: BacklinkGapSnapshot[]; total: number }> {
    const conditions = [eq(backlinkGapSnapshots.configId, configId)];
    const where = and(...conditions);
    const items = await this.db
      .select()
      .from(backlinkGapSnapshots)
      .where(where)
      .orderBy(desc(backlinkGapSnapshots.observedAt))
      .limit(options.limit ?? 50)
      .offset(options.offset ?? 0);
    const [countRow] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(backlinkGapSnapshots)
      .where(where);
    return { items, total: Number(countRow?.count ?? 0) };
  }

  async latestRunIds(configId: string, runIds: string[]): Promise<BacklinkGapSnapshot[]> {
    if (runIds.length === 0) return [];
    return this.db
      .select()
      .from(backlinkGapSnapshots)
      .where(
        and(
          eq(backlinkGapSnapshots.configId, configId),
          inArray(backlinkGapSnapshots.runId, runIds),
        ),
      );
  }
}

export class BacklinkOpportunityRepository {
  constructor(private readonly db: Database) {}

  async create(
    input: Omit<BacklinkOpportunity, 'createdAt' | 'updatedAt'>,
  ): Promise<BacklinkOpportunity | null> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(backlinkOpportunities)
      .values({ ...input, createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async findByIdInOrg(id: string, orgId: string): Promise<BacklinkOpportunity | null> {
    const [row] = await this.db
      .select()
      .from(backlinkOpportunities)
      .where(and(eq(backlinkOpportunities.id, id), eq(backlinkOpportunities.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByConfig(
    configId: string,
    options: {
      status?: BacklinkOpportunity['status'] | undefined;
      limit?: number | undefined;
      offset?: number | undefined;
    } = {},
  ): Promise<{ items: BacklinkOpportunity[]; total: number }> {
    const conditions = [eq(backlinkOpportunities.configId, configId)];
    if (options.status) conditions.push(eq(backlinkOpportunities.status, options.status));
    const where = and(...conditions);
    const items = await this.db
      .select()
      .from(backlinkOpportunities)
      .where(where)
      .orderBy(desc(backlinkOpportunities.opportunityScore))
      .limit(options.limit ?? 50)
      .offset(options.offset ?? 0);
    const [countRow] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(backlinkOpportunities)
      .where(where);
    return { items, total: Number(countRow?.count ?? 0) };
  }

  async update(
    id: string,
    orgId: string,
    patch: Partial<
      Pick<BacklinkOpportunity, 'status' | 'priority' | 'notes' | 'assignedTo' | 'opportunityScore'>
    >,
  ): Promise<void> {
    await this.db
      .update(backlinkOpportunities)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(backlinkOpportunities.id, id), eq(backlinkOpportunities.orgId, orgId)));
  }

  async delete(id: string, orgId: string): Promise<void> {
    await this.db
      .delete(backlinkOpportunities)
      .where(and(eq(backlinkOpportunities.id, id), eq(backlinkOpportunities.orgId, orgId)));
  }
}

export class BacklinkScheduleRepository {
  constructor(private readonly db: Database) {}

  async upsert(input: {
    id: string;
    orgId: string;
    projectId: string;
    configId: string;
    frequency: 'daily' | 'weekly';
    nextRunAt: number;
  }): Promise<void> {
    const now = nowSeconds();
    await this.db
      .insert(backlinkTrackingSchedules)
      .values({
        id: input.id,
        orgId: input.orgId,
        projectId: input.projectId,
        configId: input.configId,
        frequency: input.frequency,
        nextRunAt: input.nextRunAt,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: backlinkTrackingSchedules.configId,
        set: {
          frequency: input.frequency,
          nextRunAt: input.nextRunAt,
          status: 'active',
          updatedAt: now,
        },
      });
  }

  async findByConfigId(configId: string): Promise<BacklinkTrackingSchedule | null> {
    const [row] = await this.db
      .select()
      .from(backlinkTrackingSchedules)
      .where(eq(backlinkTrackingSchedules.configId, configId))
      .limit(1);
    return row ?? null;
  }

  async setStatus(configId: string, status: 'active' | 'paused'): Promise<void> {
    await this.db
      .update(backlinkTrackingSchedules)
      .set({ status, updatedAt: nowSeconds() })
      .where(eq(backlinkTrackingSchedules.configId, configId));
  }

  async listDue(now: number): Promise<BacklinkTrackingSchedule[]> {
    return this.db
      .select()
      .from(backlinkTrackingSchedules)
      .where(
        and(
          eq(backlinkTrackingSchedules.status, 'active'),
          lte(backlinkTrackingSchedules.nextRunAt, now),
        ),
      );
  }

  async markRun(id: string, lastRunAt: number, nextRunAt: number): Promise<void> {
    await this.db
      .update(backlinkTrackingSchedules)
      .set({ lastRunAt, nextRunAt, updatedAt: nowSeconds() })
      .where(eq(backlinkTrackingSchedules.id, id));
  }
}

export class BacklinkAlertRepository {
  constructor(private readonly db: Database) {}

  async createRule(input: {
    id: string;
    orgId: string;
    projectId: string;
    configId: string;
    alertType: BacklinkAlertRule['alertType'];
    threshold: number;
  }): Promise<BacklinkAlertRule> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(backlinkAlertRules)
      .values({
        id: input.id,
        orgId: input.orgId,
        projectId: input.projectId,
        configId: input.configId,
        alertType: input.alertType,
        threshold: input.threshold,
        enabled: true,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return row!;
  }

  async listRulesByConfig(configId: string): Promise<BacklinkAlertRule[]> {
    return this.db
      .select()
      .from(backlinkAlertRules)
      .where(eq(backlinkAlertRules.configId, configId));
  }

  async findRule(id: string, orgId: string): Promise<BacklinkAlertRule | null> {
    const [row] = await this.db
      .select()
      .from(backlinkAlertRules)
      .where(and(eq(backlinkAlertRules.id, id), eq(backlinkAlertRules.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async updateRule(
    id: string,
    orgId: string,
    patch: {
      threshold?: number | undefined;
      enabled?: boolean | undefined;
    },
  ): Promise<void> {
    await this.db
      .update(backlinkAlertRules)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(backlinkAlertRules.id, id), eq(backlinkAlertRules.orgId, orgId)));
  }

  async enabledRulesForConfig(configId: string): Promise<BacklinkAlertRule[]> {
    return this.db
      .select()
      .from(backlinkAlertRules)
      .where(and(eq(backlinkAlertRules.configId, configId), eq(backlinkAlertRules.enabled, true)));
  }

  async createEvent(
    input: Omit<BacklinkAlertEvent, 'createdAt' | 'acknowledged'>,
  ): Promise<BacklinkAlertEvent | null> {
    const [row] = await this.db
      .insert(backlinkAlertEvents)
      .values({ ...input, acknowledged: false, createdAt: nowSeconds() })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async listEventsByConfig(configId: string, limit = 100): Promise<BacklinkAlertEvent[]> {
    return this.db
      .select()
      .from(backlinkAlertEvents)
      .where(eq(backlinkAlertEvents.configId, configId))
      .orderBy(desc(backlinkAlertEvents.createdAt))
      .limit(limit);
  }

  async findEvent(id: string, orgId: string): Promise<BacklinkAlertEvent | null> {
    const [row] = await this.db
      .select()
      .from(backlinkAlertEvents)
      .where(and(eq(backlinkAlertEvents.id, id), eq(backlinkAlertEvents.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async acknowledge(id: string, orgId: string): Promise<void> {
    await this.db
      .update(backlinkAlertEvents)
      .set({ acknowledged: true })
      .where(and(eq(backlinkAlertEvents.id, id), eq(backlinkAlertEvents.orgId, orgId)));
  }
}

export class BacklinkExportRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    projectId: string;
    userId: string;
    configId: string;
    exportKind: BacklinkExport['exportKind'];
  }): Promise<BacklinkExport> {
    const [row] = await this.db
      .insert(backlinkExports)
      .values({
        id: input.id,
        orgId: input.orgId,
        projectId: input.projectId,
        userId: input.userId,
        configId: input.configId,
        exportKind: input.exportKind,
        format: 'csv',
        status: 'pending',
        createdAt: nowSeconds(),
      })
      .returning();
    return row!;
  }

  async complete(
    id: string,
    storageKey: string | null,
    fileName: string,
    rowCount: number,
    fileSize: number,
  ): Promise<void> {
    await this.db
      .update(backlinkExports)
      .set({
        status: 'completed',
        storageKey,
        fileName,
        rowCount,
        fileSize,
        completedAt: nowSeconds(),
      })
      .where(eq(backlinkExports.id, id));
  }

  async markFailed(id: string): Promise<void> {
    await this.db
      .update(backlinkExports)
      .set({ status: 'failed', completedAt: nowSeconds() })
      .where(eq(backlinkExports.id, id));
  }

  async findByIdInOrg(id: string, orgId: string): Promise<BacklinkExport | null> {
    const [row] = await this.db
      .select()
      .from(backlinkExports)
      .where(and(eq(backlinkExports.id, id), eq(backlinkExports.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }
}

export class BacklinkProviderHistoryRepository {
  constructor(private readonly db: Database) {}

  /** Immutable provider-supplied historical observation; dedup per date+endpoint. */
  async insert(input: {
    orgId: string;
    projectId: string;
    configId: string;
    runId: string;
    endpoint: string;
    targetDomain: string;
    observedDate: string;
    metrics: Record<string, unknown>;
    provider: string;
  }): Promise<boolean> {
    const result = await this.db
      .insert(backlinkProviderHistory)
      .values({
        id: crypto.randomUUID(),
        orgId: input.orgId,
        projectId: input.projectId,
        configId: input.configId,
        runId: input.runId,
        endpoint: input.endpoint,
        targetDomain: input.targetDomain,
        observedDate: input.observedDate,
        metrics: input.metrics,
        provider: input.provider,
        retrievedAt: nowSeconds(),
        createdAt: nowSeconds(),
      })
      .onConflictDoNothing()
      .returning({ id: backlinkProviderHistory.id });
    return result.length > 0;
  }

  async listByConfig(configId: string, limit = 500): Promise<BacklinkProviderHistory[]> {
    return this.db
      .select()
      .from(backlinkProviderHistory)
      .where(eq(backlinkProviderHistory.configId, configId))
      .orderBy(desc(backlinkProviderHistory.observedDate))
      .limit(limit);
  }
}

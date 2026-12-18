import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import { nowSeconds } from '@/db/clock';
import {
  competitorAnalysisConfigs,
  competitorAnalysisRuns,
  competitorDiscoveryResults,
  competitorDiscoveryRuns,
  competitorDomainSnapshots,
  competitorDomains,
  competitorExports,
  competitorKeywordGaps,
  competitorKeywordSnapshots,
  competitorOpportunities,
  type CompetitorAnalysisConfig,
  type CompetitorAnalysisRun,
  type CompetitorDiscoveryResult,
  type CompetitorDiscoveryRun,
  type CompetitorDomain,
  type CompetitorDomainSnapshot,
  type CompetitorExport,
  type CompetitorKeywordGap,
  type CompetitorKeywordSnapshot,
  type CompetitorOpportunity,
} from '@/db/schema';
import type { ProviderPositionDistribution } from '@/server/providers/types';

/** D1 persistence for the competitor-analysis module. All reads are org-scoped. */

export interface NewCompetitorConfig {
  id: string;
  orgId: string;
  projectId: string;
  userId: string;
  name: string;
  targetDomain: string;
  locationCode: number;
  locationName: string;
  languageCode: string;
  settings: Record<string, unknown>;
}

export type RelevanceStatus = 'pending' | 'relevant' | 'irrelevant' | 'ignored';
export type MonitoringStatus = 'monitored' | 'paused' | 'not_monitored';

export class CompetitorConfigRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewCompetitorConfig): Promise<CompetitorAnalysisConfig> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(competitorAnalysisConfigs)
      .values({ ...input, status: 'active', createdAt: now, updatedAt: now })
      .returning();
    if (!row) throw new Error('Failed to create competitor analysis configuration');
    return row;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<CompetitorAnalysisConfig | null> {
    const [row] = await this.db
      .select()
      .from(competitorAnalysisConfigs)
      .where(and(eq(competitorAnalysisConfigs.orgId, orgId), eq(competitorAnalysisConfigs.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listByOrg(orgId: string, projectId?: string): Promise<CompetitorAnalysisConfig[]> {
    const conditions = [eq(competitorAnalysisConfigs.orgId, orgId)];
    if (projectId) conditions.push(eq(competitorAnalysisConfigs.projectId, projectId));
    return this.db
      .select()
      .from(competitorAnalysisConfigs)
      .where(and(...conditions))
      .orderBy(desc(competitorAnalysisConfigs.createdAt));
  }

  async update(
    orgId: string,
    id: string,
    patch: Partial<
      Pick<
        CompetitorAnalysisConfig,
        | 'name'
        | 'targetDomain'
        | 'locationCode'
        | 'locationName'
        | 'languageCode'
        | 'settings'
        | 'status'
      >
    >,
  ): Promise<CompetitorAnalysisConfig | null> {
    const [row] = await this.db
      .update(competitorAnalysisConfigs)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(competitorAnalysisConfigs.orgId, orgId), eq(competitorAnalysisConfigs.id, id)))
      .returning();
    return row ?? null;
  }

  async delete(orgId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(competitorAnalysisConfigs)
      .where(and(eq(competitorAnalysisConfigs.orgId, orgId), eq(competitorAnalysisConfigs.id, id)))
      .returning({ id: competitorAnalysisConfigs.id });
    return rows.length > 0;
  }
}

export interface NewCompetitorDomain {
  id: string;
  orgId: string;
  projectId: string;
  analysisConfigId: string;
  domain: string;
  originalDomain: string | null;
  displayName: string | null;
  competitorType: CompetitorDomain['competitorType'];
  discoverySource: 'manual' | 'discovery';
  relevanceStatus: RelevanceStatus;
  monitoringStatus: MonitoringStatus;
}

export class CompetitorDomainRepository {
  constructor(private readonly db: Database) {}

  /** Inserts a competitor domain; returns the row, or null when it already exists. */
  async upsert(input: NewCompetitorDomain): Promise<CompetitorDomain | null> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(competitorDomains)
      .values({
        ...input,
        firstDiscoveredAt: now,
        lastDiscoveredAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<CompetitorDomain | null> {
    const [row] = await this.db
      .select()
      .from(competitorDomains)
      .where(and(eq(competitorDomains.orgId, orgId), eq(competitorDomains.id, id)))
      .limit(1);
    return row ?? null;
  }

  async findByConfigAndDomain(
    analysisConfigId: string,
    domain: string,
  ): Promise<CompetitorDomain | null> {
    const [row] = await this.db
      .select()
      .from(competitorDomains)
      .where(
        and(
          eq(competitorDomains.analysisConfigId, analysisConfigId),
          eq(competitorDomains.domain, domain),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  async listByConfig(
    analysisConfigId: string,
    filters: { relevanceStatus?: RelevanceStatus; monitoringStatus?: MonitoringStatus } = {},
  ): Promise<CompetitorDomain[]> {
    const conditions = [eq(competitorDomains.analysisConfigId, analysisConfigId)];
    if (filters.relevanceStatus) {
      conditions.push(eq(competitorDomains.relevanceStatus, filters.relevanceStatus));
    }
    if (filters.monitoringStatus) {
      conditions.push(eq(competitorDomains.monitoringStatus, filters.monitoringStatus));
    }
    return this.db
      .select()
      .from(competitorDomains)
      .where(and(...conditions))
      .orderBy(desc(competitorDomains.createdAt));
  }

  async listMonitored(analysisConfigId: string): Promise<CompetitorDomain[]> {
    return this.db
      .select()
      .from(competitorDomains)
      .where(
        and(
          eq(competitorDomains.analysisConfigId, analysisConfigId),
          eq(competitorDomains.monitoringStatus, 'monitored'),
        ),
      )
      .orderBy(asc(competitorDomains.domain));
  }

  async countByConfig(analysisConfigId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(competitorDomains)
      .where(eq(competitorDomains.analysisConfigId, analysisConfigId));
    return row?.count ?? 0;
  }

  async update(
    orgId: string,
    id: string,
    patch: Partial<
      Pick<
        CompetitorDomain,
        'displayName' | 'competitorType' | 'relevanceStatus' | 'monitoringStatus' | 'originalDomain'
      >
    >,
  ): Promise<CompetitorDomain | null> {
    const [row] = await this.db
      .update(competitorDomains)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(competitorDomains.orgId, orgId), eq(competitorDomains.id, id)))
      .returning();
    return row ?? null;
  }

  async delete(orgId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(competitorDomains)
      .where(and(eq(competitorDomains.orgId, orgId), eq(competitorDomains.id, id)))
      .returning({ id: competitorDomains.id });
    return rows.length > 0;
  }
}

export class DiscoveryRunRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    projectId: string;
    analysisConfigId: string;
    targetDomain: string;
    locationCode: number;
    languageCode: string;
  }): Promise<CompetitorDiscoveryRun> {
    const [row] = await this.db
      .insert(competitorDiscoveryRuns)
      .values({ ...input, status: 'pending', createdAt: nowSeconds() })
      .returning();
    if (!row) throw new Error('Failed to create discovery run');
    return row;
  }

  async markRunning(id: string, provider: string | null): Promise<void> {
    await this.db
      .update(competitorDiscoveryRuns)
      .set({ status: 'running', provider, startedAt: nowSeconds() })
      .where(eq(competitorDiscoveryRuns.id, id));
  }

  async markCompleted(
    id: string,
    summary: { resultCount: number; providerCost: string | null; currency: string | null },
  ): Promise<void> {
    await this.db
      .update(competitorDiscoveryRuns)
      .set({
        status: 'completed',
        resultCount: summary.resultCount,
        providerCost: summary.providerCost,
        currency: summary.currency,
        completedAt: nowSeconds(),
      })
      .where(eq(competitorDiscoveryRuns.id, id));
  }

  async markFailed(id: string, errorCode: string): Promise<void> {
    await this.db
      .update(competitorDiscoveryRuns)
      .set({ status: 'failed', errorCode, completedAt: nowSeconds() })
      .where(eq(competitorDiscoveryRuns.id, id));
  }

  async findByIdInOrg(orgId: string, id: string): Promise<CompetitorDiscoveryRun | null> {
    const [row] = await this.db
      .select()
      .from(competitorDiscoveryRuns)
      .where(and(eq(competitorDiscoveryRuns.orgId, orgId), eq(competitorDiscoveryRuns.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listByConfig(analysisConfigId: string, limit = 20): Promise<CompetitorDiscoveryRun[]> {
    return this.db
      .select()
      .from(competitorDiscoveryRuns)
      .where(eq(competitorDiscoveryRuns.analysisConfigId, analysisConfigId))
      .orderBy(desc(competitorDiscoveryRuns.createdAt))
      .limit(limit);
  }
}

export class DiscoveryResultRepository {
  constructor(private readonly db: Database) {}

  /** Inserts candidates; duplicates within a run are skipped. Returns inserted count. */
  async insertMany(
    rows: (Omit<CompetitorDiscoveryResult, 'createdAt'> & { createdAt?: number })[],
  ): Promise<number> {
    if (rows.length === 0) return 0;
    const inserted = await this.db
      .insert(competitorDiscoveryResults)
      .values(rows.map((row) => ({ ...row, createdAt: row.createdAt ?? nowSeconds() })))
      .onConflictDoNothing()
      .returning({ id: competitorDiscoveryResults.id });
    return inserted.length;
  }

  async listByRun(discoveryRunId: string): Promise<CompetitorDiscoveryResult[]> {
    return this.db
      .select()
      .from(competitorDiscoveryResults)
      .where(eq(competitorDiscoveryResults.discoveryRunId, discoveryRunId))
      .orderBy(desc(competitorDiscoveryResults.createdAt));
  }

  async listByRunAndStatus(
    discoveryRunId: string,
    relevanceStatus: RelevanceStatus,
  ): Promise<CompetitorDiscoveryResult[]> {
    return this.db
      .select()
      .from(competitorDiscoveryResults)
      .where(
        and(
          eq(competitorDiscoveryResults.discoveryRunId, discoveryRunId),
          eq(competitorDiscoveryResults.relevanceStatus, relevanceStatus),
        ),
      )
      .orderBy(desc(competitorDiscoveryResults.createdAt));
  }

  async findByIdInOrg(orgId: string, id: string): Promise<CompetitorDiscoveryResult | null> {
    const [row] = await this.db
      .select()
      .from(competitorDiscoveryResults)
      .where(
        and(eq(competitorDiscoveryResults.orgId, orgId), eq(competitorDiscoveryResults.id, id)),
      )
      .limit(1);
    return row ?? null;
  }

  async updateRelevance(
    orgId: string,
    id: string,
    relevanceStatus: RelevanceStatus,
  ): Promise<CompetitorDiscoveryResult | null> {
    const [row] = await this.db
      .update(competitorDiscoveryResults)
      .set({ relevanceStatus })
      .where(
        and(eq(competitorDiscoveryResults.orgId, orgId), eq(competitorDiscoveryResults.id, id)),
      )
      .returning();
    return row ?? null;
  }
}

export interface NewDomainSnapshot {
  id: string;
  orgId: string;
  projectId: string;
  analysisConfigId: string;
  competitorDomainId: string | null;
  domain: string;
  locationCode: number;
  languageCode: string;
  organicKeywordCount: number | null;
  organicEstimatedTraffic: number | null;
  organicPositionDistribution: ProviderPositionDistribution | null;
  paidKeywordCount: number | null;
  paidEstimatedTraffic: number | null;
  estimatedPaidTrafficCost: number | null;
  sourceType: 'openseotracker' | 'provider_historical';
  provider: string | null;
  providerObservedAt: number | null;
  providerTaskId: string | null;
}

export class DomainSnapshotRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewDomainSnapshot): Promise<CompetitorDomainSnapshot> {
    const [row] = await this.db
      .insert(competitorDomainSnapshots)
      .values({ ...input, retrievedAt: nowSeconds(), createdAt: nowSeconds() })
      .returning();
    if (!row) throw new Error('Failed to create domain snapshot');
    return row;
  }

  async latestByDomain(analysisConfigId: string): Promise<Map<string, CompetitorDomainSnapshot>> {
    const rows = await this.db
      .select()
      .from(competitorDomainSnapshots)
      .where(eq(competitorDomainSnapshots.analysisConfigId, analysisConfigId))
      .orderBy(desc(competitorDomainSnapshots.retrievedAt));
    const latest = new Map<string, CompetitorDomainSnapshot>();
    for (const row of rows) {
      if (!latest.has(row.domain)) latest.set(row.domain, row);
    }
    return latest;
  }

  async listByDomain(
    analysisConfigId: string,
    domain: string,
    range?: { from?: number; to?: number },
  ): Promise<CompetitorDomainSnapshot[]> {
    const conditions = [
      eq(competitorDomainSnapshots.analysisConfigId, analysisConfigId),
      eq(competitorDomainSnapshots.domain, domain),
    ];
    if (range?.from !== undefined) {
      conditions.push(gte(competitorDomainSnapshots.retrievedAt, range.from));
    }
    if (range?.to !== undefined) {
      conditions.push(lte(competitorDomainSnapshots.retrievedAt, range.to));
    }
    return this.db
      .select()
      .from(competitorDomainSnapshots)
      .where(and(...conditions))
      .orderBy(asc(competitorDomainSnapshots.retrievedAt));
  }

  async listByConfig(analysisConfigId: string, limit = 500): Promise<CompetitorDomainSnapshot[]> {
    return this.db
      .select()
      .from(competitorDomainSnapshots)
      .where(eq(competitorDomainSnapshots.analysisConfigId, analysisConfigId))
      .orderBy(desc(competitorDomainSnapshots.retrievedAt))
      .limit(limit);
  }
}

export interface NewKeywordSnapshot {
  id: string;
  orgId: string;
  projectId: string;
  analysisConfigId: string;
  competitorDomainId: string | null;
  domain: string;
  keywordId: string | null;
  keyword: string;
  normalizedKeyword: string;
  locationCode: number;
  languageCode: string;
  organicPosition: number | null;
  rankingUrl: string | null;
  searchVolume: number | null;
  cpc: string | null;
  competition: string | null;
  searchIntent: string | null;
  estimatedTraffic: number | null;
  sourceType: 'openseotracker' | 'provider_historical';
  providerObservedAt: number | null;
  providerTaskId: string | null;
}

export class KeywordSnapshotRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewKeywordSnapshot): Promise<CompetitorKeywordSnapshot> {
    const [row] = await this.db
      .insert(competitorKeywordSnapshots)
      .values({ ...input, retrievedAt: nowSeconds(), createdAt: nowSeconds() })
      .returning();
    if (!row) throw new Error('Failed to create keyword snapshot');
    return row;
  }

  async createMany(inputs: NewKeywordSnapshot[]): Promise<number> {
    if (inputs.length === 0) return 0;
    const rows = await this.db
      .insert(competitorKeywordSnapshots)
      .values(
        inputs.map((input) => ({ ...input, retrievedAt: nowSeconds(), createdAt: nowSeconds() })),
      )
      .returning({ id: competitorKeywordSnapshots.id });
    return rows.length;
  }

  async listByDomain(
    analysisConfigId: string,
    domain: string,
    limit = 2000,
  ): Promise<CompetitorKeywordSnapshot[]> {
    return this.db
      .select()
      .from(competitorKeywordSnapshots)
      .where(
        and(
          eq(competitorKeywordSnapshots.analysisConfigId, analysisConfigId),
          eq(competitorKeywordSnapshots.domain, domain),
        ),
      )
      .orderBy(desc(competitorKeywordSnapshots.retrievedAt))
      .limit(limit);
  }

  async listByConfig(analysisConfigId: string, limit = 5000): Promise<CompetitorKeywordSnapshot[]> {
    return this.db
      .select()
      .from(competitorKeywordSnapshots)
      .where(eq(competitorKeywordSnapshots.analysisConfigId, analysisConfigId))
      .orderBy(desc(competitorKeywordSnapshots.retrievedAt))
      .limit(limit);
  }

  /** Most recent snapshot row per (domain, normalizedKeyword) for a config. */
  async latestPerDomainKeyword(
    analysisConfigId: string,
  ): Promise<Map<string, CompetitorKeywordSnapshot>> {
    const rows = await this.db
      .select()
      .from(competitorKeywordSnapshots)
      .where(eq(competitorKeywordSnapshots.analysisConfigId, analysisConfigId))
      .orderBy(desc(competitorKeywordSnapshots.retrievedAt))
      .limit(10000);
    const latest = new Map<string, CompetitorKeywordSnapshot>();
    for (const row of rows) {
      const key = `${row.domain}::${row.normalizedKeyword}`;
      if (!latest.has(key)) latest.set(key, row);
    }
    return latest;
  }

  async countByConfig(analysisConfigId: string): Promise<number> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(competitorKeywordSnapshots)
      .where(eq(competitorKeywordSnapshots.analysisConfigId, analysisConfigId));
    return row?.count ?? 0;
  }
}

export class AnalysisRunRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    projectId: string;
    userId: string | null;
    analysisConfigId: string;
    runType: CompetitorAnalysisRun['runType'];
    targetDomain: string;
    parameters: Record<string, unknown> | null;
  }): Promise<CompetitorAnalysisRun> {
    const [row] = await this.db
      .insert(competitorAnalysisRuns)
      .values({ ...input, status: 'pending', createdAt: nowSeconds() })
      .returning();
    if (!row) throw new Error('Failed to create analysis run');
    return row;
  }

  async markRunning(id: string): Promise<void> {
    await this.db
      .update(competitorAnalysisRuns)
      .set({ status: 'running', startedAt: nowSeconds() })
      .where(eq(competitorAnalysisRuns.id, id));
  }

  async markCompleted(
    id: string,
    summary: {
      resultSummary: Record<string, unknown>;
      providerCost: string | null;
      currency: string | null;
    },
  ): Promise<void> {
    await this.db
      .update(competitorAnalysisRuns)
      .set({
        status: 'completed',
        resultSummary: summary.resultSummary,
        providerCost: summary.providerCost,
        currency: summary.currency,
        completedAt: nowSeconds(),
      })
      .where(eq(competitorAnalysisRuns.id, id));
  }

  async markFailed(id: string, errorCode: string): Promise<void> {
    await this.db
      .update(competitorAnalysisRuns)
      .set({ status: 'failed', errorCode, completedAt: nowSeconds() })
      .where(eq(competitorAnalysisRuns.id, id));
  }

  async findByIdInOrg(orgId: string, id: string): Promise<CompetitorAnalysisRun | null> {
    const [row] = await this.db
      .select()
      .from(competitorAnalysisRuns)
      .where(and(eq(competitorAnalysisRuns.orgId, orgId), eq(competitorAnalysisRuns.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listByConfig(analysisConfigId: string, limit = 20): Promise<CompetitorAnalysisRun[]> {
    return this.db
      .select()
      .from(competitorAnalysisRuns)
      .where(eq(competitorAnalysisRuns.analysisConfigId, analysisConfigId))
      .orderBy(desc(competitorAnalysisRuns.createdAt))
      .limit(limit);
  }
}

export interface NewKeywordGap {
  id: string;
  orgId: string;
  projectId: string;
  analysisRunId: string;
  analysisConfigId: string;
  keywordId: string | null;
  targetDomain: string;
  competitorDomain: string;
  keyword: string;
  normalizedKeyword: string;
  keywordCategory: CompetitorKeywordGap['keywordCategory'];
  targetPosition: number | null;
  competitorPosition: number | null;
  searchVolume: number | null;
  cpc: string | null;
  searchIntent: string | null;
  positionDifference: number | null;
  opportunityScore: number | null;
  scoreVersion: string | null;
}

export class GapRepository {
  constructor(private readonly db: Database) {}

  async insertMany(rows: NewKeywordGap[]): Promise<number> {
    if (rows.length === 0) return 0;
    const inserted = await this.db
      .insert(competitorKeywordGaps)
      .values(rows.map((row) => ({ ...row, createdAt: nowSeconds() })))
      .returning({ id: competitorKeywordGaps.id });
    return inserted.length;
  }

  async listByRun(
    analysisRunId: string,
    category?: CompetitorKeywordGap['keywordCategory'],
  ): Promise<CompetitorKeywordGap[]> {
    const conditions = [eq(competitorKeywordGaps.analysisRunId, analysisRunId)];
    if (category) conditions.push(eq(competitorKeywordGaps.keywordCategory, category));
    return this.db
      .select()
      .from(competitorKeywordGaps)
      .where(and(...conditions))
      .orderBy(desc(competitorKeywordGaps.opportunityScore), asc(competitorKeywordGaps.keyword))
      .limit(1000);
  }

  async countsByCategory(analysisRunId: string): Promise<Record<string, number>> {
    const rows = await this.db
      .select({
        category: competitorKeywordGaps.keywordCategory,
        count: sql<number>`count(*)`,
      })
      .from(competitorKeywordGaps)
      .where(eq(competitorKeywordGaps.analysisRunId, analysisRunId))
      .groupBy(competitorKeywordGaps.keywordCategory);
    const counts: Record<string, number> = {};
    for (const row of rows) counts[row.category] = row.count;
    return counts;
  }
}

export interface NewOpportunity {
  id: string;
  orgId: string;
  projectId: string;
  analysisConfigId: string;
  keywordId: string | null;
  keyword: string;
  sourceCompetitorDomainId: string | null;
  opportunityType: CompetitorOpportunity['opportunityType'];
  opportunityScore: number | null;
  scoreVersion: string | null;
}

export class OpportunityRepository {
  constructor(private readonly db: Database) {}

  /** Upserts an opportunity; existing rows keep their pipeline status. */
  async upsert(input: NewOpportunity): Promise<CompetitorOpportunity | null> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(competitorOpportunities)
      .values({ ...input, status: 'new', createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<CompetitorOpportunity | null> {
    const [row] = await this.db
      .select()
      .from(competitorOpportunities)
      .where(and(eq(competitorOpportunities.orgId, orgId), eq(competitorOpportunities.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listByConfig(
    analysisConfigId: string,
    filters: {
      status?: CompetitorOpportunity['status'];
      opportunityType?: CompetitorOpportunity['opportunityType'];
    } = {},
  ): Promise<CompetitorOpportunity[]> {
    const conditions = [eq(competitorOpportunities.analysisConfigId, analysisConfigId)];
    if (filters.status) conditions.push(eq(competitorOpportunities.status, filters.status));
    if (filters.opportunityType) {
      conditions.push(eq(competitorOpportunities.opportunityType, filters.opportunityType));
    }
    return this.db
      .select()
      .from(competitorOpportunities)
      .where(and(...conditions))
      .orderBy(
        desc(competitorOpportunities.opportunityScore),
        desc(competitorOpportunities.createdAt),
      )
      .limit(500);
  }

  async update(
    orgId: string,
    id: string,
    patch: Partial<Pick<CompetitorOpportunity, 'status' | 'priority' | 'notes'>>,
  ): Promise<CompetitorOpportunity | null> {
    const [row] = await this.db
      .update(competitorOpportunities)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(competitorOpportunities.orgId, orgId), eq(competitorOpportunities.id, id)))
      .returning();
    return row ?? null;
  }
}

export interface NewCompetitorExport {
  id: string;
  orgId: string;
  projectId: string;
  userId: string;
  analysisConfigId: string;
  analysisRunId: string | null;
  exportType: CompetitorExport['exportType'];
}

export class CompetitorExportRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewCompetitorExport): Promise<CompetitorExport> {
    const [row] = await this.db
      .insert(competitorExports)
      .values({ ...input, format: 'csv', status: 'pending', createdAt: nowSeconds() })
      .returning();
    if (!row) throw new Error('Failed to create export record');
    return row;
  }

  async markCompleted(
    id: string,
    summary: {
      storageKey: string | null;
      fileName: string | null;
      rowCount: number;
      fileSize: number | null;
    },
  ): Promise<void> {
    await this.db
      .update(competitorExports)
      .set({ status: 'completed', ...summary, completedAt: nowSeconds() })
      .where(eq(competitorExports.id, id));
  }

  async markFailed(id: string): Promise<void> {
    await this.db
      .update(competitorExports)
      .set({ status: 'failed', completedAt: nowSeconds() })
      .where(eq(competitorExports.id, id));
  }

  async findByIdInOrg(orgId: string, id: string): Promise<CompetitorExport | null> {
    const [row] = await this.db
      .select()
      .from(competitorExports)
      .where(and(eq(competitorExports.orgId, orgId), eq(competitorExports.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listByConfig(analysisConfigId: string, limit = 20): Promise<CompetitorExport[]> {
    return this.db
      .select()
      .from(competitorExports)
      .where(eq(competitorExports.analysisConfigId, analysisConfigId))
      .orderBy(desc(competitorExports.createdAt))
      .limit(limit);
  }
}

/** Loads gap rows for export regeneration. */
export async function listGapsForExport(
  db: Database,
  analysisRunId: string,
): Promise<CompetitorKeywordGap[]> {
  return db
    .select()
    .from(competitorKeywordGaps)
    .where(inArray(competitorKeywordGaps.analysisRunId, [analysisRunId]))
    .orderBy(desc(competitorKeywordGaps.opportunityScore));
}

import { and, desc, eq, gte, lte, sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import { nowSeconds } from '@/db/clock';
import {
  keywordMetricsSnapshots,
  keywordResearches,
  keywordResults,
  providerUsageEvents,
  researchExports,
  serpItems,
  serpSnapshots,
  type KeywordResearch,
  type KeywordResult,
  type ResearchExport,
  type SerpItem,
  type SerpSnapshot,
} from '@/db/schema';
import type {
  NormalizedKeywordResult,
  NormalizedSerpResult,
  ProviderErrorCode,
} from '@/server/providers/types';

/** D1 persistence for the keyword-research module. All reads are org-scoped. */

export interface NewResearch {
  id: string;
  orgId: string;
  projectId: string | null;
  userId: string;
  seedKeyword: string;
  researchType: 'suggestions' | 'metrics' | 'serp';
  locationCode: number;
  locationName: string;
  languageCode: string;
}

export class KeywordResearchRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewResearch): Promise<KeywordResearch> {
    const [row] = await this.db
      .insert(keywordResearches)
      .values({
        ...input,
        status: 'running',
        createdAt: nowSeconds(),
      })
      .returning();
    if (!row) throw new Error('Failed to create research');
    return row;
  }

  async complete(id: string, totalResults: number): Promise<void> {
    await this.db
      .update(keywordResearches)
      .set({ status: 'completed', totalResults, completedAt: nowSeconds() })
      .where(eq(keywordResearches.id, id));
  }

  async fail(id: string): Promise<void> {
    await this.db
      .update(keywordResearches)
      .set({ status: 'failed', completedAt: nowSeconds() })
      .where(eq(keywordResearches.id, id));
  }

  async findByIdInOrg(orgId: string, id: string): Promise<KeywordResearch | null> {
    const [row] = await this.db
      .select()
      .from(keywordResearches)
      .where(and(eq(keywordResearches.orgId, orgId), eq(keywordResearches.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listByOrg(
    orgId: string,
    options: {
      researchType?: 'suggestions' | 'metrics' | 'serp';
      projectId?: string;
      createdAfter?: number;
      createdBefore?: number;
      limit: number;
      offset: number;
    },
  ): Promise<{ items: KeywordResearch[]; total: number }> {
    const conditions = [eq(keywordResearches.orgId, orgId)];
    if (options.researchType)
      conditions.push(eq(keywordResearches.researchType, options.researchType));
    if (options.projectId) conditions.push(eq(keywordResearches.projectId, options.projectId));
    if (options.createdAfter)
      conditions.push(gte(keywordResearches.createdAt, options.createdAfter));
    if (options.createdBefore)
      conditions.push(lte(keywordResearches.createdAt, options.createdBefore));
    const where = and(...conditions);

    const items = await this.db
      .select()
      .from(keywordResearches)
      .where(where)
      .orderBy(desc(keywordResearches.createdAt))
      .limit(options.limit)
      .offset(options.offset);

    const countRows = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(keywordResearches)
      .where(where);
    const total = Number(countRows[0]?.count ?? 0);
    return { items, total };
  }

  async insertResults(
    research: KeywordResearch,
    results: NormalizedKeywordResult[],
  ): Promise<number> {
    if (results.length === 0) return 0;
    const retrievedAt = nowSeconds();
    const rows = results.map((r) => ({
      id: crypto.randomUUID(),
      researchId: research.id,
      orgId: research.orgId,
      projectId: research.projectId,
      keyword: r.keyword,
      locationCode: r.locationCode,
      languageCode: r.languageCode,
      searchVolume: r.searchVolume,
      cpc: r.cpc,
      cpcCurrency: r.cpcCurrency,
      competition: r.competition,
      competitionLevel: r.competitionLevel,
      searchIntent: r.searchIntent,
      monthlySearches: r.monthlySearches,
      keywordDifficulty: r.keywordDifficulty,
      provider: r.provider,
      providerUpdatedAt: r.providerUpdatedAt,
      retrievedAt,
    }));
    // Ignore duplicates within the same research (idempotent redelivery).
    await this.db.insert(keywordResults).values(rows).onConflictDoNothing();
    return rows.length;
  }

  async insertMetricsSnapshots(
    orgId: string,
    projectId: string | null,
    results: NormalizedKeywordResult[],
  ): Promise<void> {
    if (results.length === 0) return;
    const observedAt = nowSeconds();
    await this.db.insert(keywordMetricsSnapshots).values(
      results.map((r) => ({
        id: crypto.randomUUID(),
        orgId,
        projectId,
        keyword: r.keyword,
        locationCode: r.locationCode,
        languageCode: r.languageCode,
        searchVolume: r.searchVolume,
        cpc: r.cpc,
        cpcCurrency: r.cpcCurrency,
        competition: r.competition,
        competitionLevel: r.competitionLevel,
        searchIntent: r.searchIntent,
        provider: r.provider,
        observedAt,
      })),
    );
  }

  async listResults(researchId: string): Promise<KeywordResult[]> {
    return this.db
      .select()
      .from(keywordResults)
      .where(eq(keywordResults.researchId, researchId))
      .orderBy(desc(keywordResults.searchVolume));
  }

  async saveSerp(
    research: KeywordResearch,
    serp: NormalizedSerpResult,
  ): Promise<{ snapshotId: string; itemCount: number }> {
    const snapshotId = crypto.randomUUID();
    await this.db.insert(serpSnapshots).values({
      id: snapshotId,
      researchId: research.id,
      orgId: research.orgId,
      projectId: research.projectId,
      keyword: serp.keyword,
      locationCode: serp.locationCode,
      languageCode: serp.languageCode,
      device: serp.device,
      totalResults: serp.totalResults,
      retrievedAt: nowSeconds(),
    });
    if (serp.items.length > 0) {
      await this.db
        .insert(serpItems)
        .values(
          serp.items.map((item) => ({
            id: crypto.randomUUID(),
            serpSnapshotId: snapshotId,
            position: item.position,
            type: item.type,
            title: item.title,
            url: item.url,
            domain: item.domain,
            description: item.description,
            displayedUrl: item.displayedUrl,
            breadcrumb: item.breadcrumb,
            additionalData: item.additionalData,
          })),
        )
        .onConflictDoNothing();
    }
    return { snapshotId, itemCount: serp.items.length };
  }

  async getSerpSnapshot(
    orgId: string,
    researchId: string,
  ): Promise<{
    snapshot: SerpSnapshot;
    items: SerpItem[];
  } | null> {
    const [snapshot] = await this.db
      .select()
      .from(serpSnapshots)
      .where(and(eq(serpSnapshots.orgId, orgId), eq(serpSnapshots.researchId, researchId)))
      .limit(1);
    if (!snapshot) return null;
    const items = await this.db
      .select()
      .from(serpItems)
      .where(eq(serpItems.serpSnapshotId, snapshot.id))
      .orderBy(serpItems.position);
    return { snapshot, items };
  }
}

export interface NewUsageEvent {
  /** Defaults to 'dataforseo' when omitted (Phase 2 ledger). */
  provider?: string;
  orgId: string;
  projectId: string | null;
  userId: string | null;
  endpoint: string;
  requestId: string | null;
  operationType: string;
  requestedCount: number | null;
  returnedCount: number | null;
  providerCost: string | null;
  currency: string | null;
  durationMs: number | null;
  status: 'success' | 'error';
  errorCode: ProviderErrorCode | null;
}

export class ProviderUsageRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewUsageEvent): Promise<void> {
    await this.db.insert(providerUsageEvents).values({
      id: crypto.randomUUID(),
      createdAt: nowSeconds(),
      ...input,
      provider: input.provider ?? 'dataforseo',
    });
  }

  async summary(
    orgId: string,
    options: { projectId?: string; since?: number },
  ): Promise<{
    totalRequests: number;
    successCount: number;
    errorCount: number;
    keywordsResearched: number;
    totalCost: number | null;
    byEndpoint: { endpoint: string; requests: number; cost: number | null }[];
    byProject: { projectId: string | null; requests: number; cost: number | null }[];
  }> {
    const conditions = [eq(providerUsageEvents.orgId, orgId)];
    if (options.projectId) conditions.push(eq(providerUsageEvents.projectId, options.projectId));
    if (options.since) conditions.push(gte(providerUsageEvents.createdAt, options.since));
    const where = and(...conditions);

    const events = await this.db
      .select()
      .from(providerUsageEvents)
      .where(where)
      .orderBy(desc(providerUsageEvents.createdAt));

    const byEndpoint = new Map<string, { requests: number; cost: number }>();
    const byProject = new Map<string, { requests: number; cost: number }>();
    let successCount = 0;
    let errorCount = 0;
    let keywords = 0;
    let totalCost = 0;
    let sawCost = false;

    for (const e of events) {
      if (e.status === 'success') successCount += 1;
      else errorCount += 1;
      keywords += e.returnedCount ?? 0;
      const cost = e.providerCost === null ? null : Number(e.providerCost);
      if (cost !== null && Number.isFinite(cost)) {
        sawCost = true;
        totalCost += cost;
        const ep = byEndpoint.get(e.endpoint) ?? { requests: 0, cost: 0 };
        byEndpoint.set(e.endpoint, { requests: ep.requests + 1, cost: ep.cost + cost });
        const key = e.projectId ?? 'none';
        const pr = byProject.get(key) ?? { requests: 0, cost: 0 };
        byProject.set(key, { requests: pr.requests + 1, cost: pr.cost + cost });
      } else {
        const ep = byEndpoint.get(e.endpoint) ?? { requests: 0, cost: 0 };
        byEndpoint.set(e.endpoint, { requests: ep.requests + 1, cost: ep.cost });
        const key = e.projectId ?? 'none';
        const pr = byProject.get(key) ?? { requests: 0, cost: 0 };
        byProject.set(key, { requests: pr.requests + 1, cost: pr.cost });
      }
    }

    return {
      totalRequests: events.length,
      successCount,
      errorCount,
      keywordsResearched: keywords,
      totalCost: sawCost ? totalCost : null,
      byEndpoint: [...byEndpoint.entries()].map(([endpoint, v]) => ({ endpoint, ...v })),
      byProject: [...byProject.entries()].map(([projectId, v]) => ({ projectId, ...v })),
    };
  }
}

export class ResearchExportRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    orgId: string;
    projectId: string | null;
    userId: string;
    researchId: string;
    fileName: string;
  }): Promise<ResearchExport> {
    const [row] = await this.db
      .insert(researchExports)
      .values({
        id: crypto.randomUUID(),
        format: 'csv',
        status: 'pending',
        createdAt: nowSeconds(),
        ...input,
      })
      .returning();
    if (!row) throw new Error('Failed to create export');
    return row;
  }

  async complete(
    id: string,
    storageKey: string | null,
    rowCount: number,
    fileSize: number,
  ): Promise<void> {
    await this.db
      .update(researchExports)
      .set({
        status: 'completed',
        storageKey,
        rowCount,
        fileSize,
        completedAt: nowSeconds(),
      })
      .where(eq(researchExports.id, id));
  }

  async fail(id: string): Promise<void> {
    await this.db
      .update(researchExports)
      .set({ status: 'failed', completedAt: nowSeconds() })
      .where(eq(researchExports.id, id));
  }

  async findByIdInOrg(orgId: string, id: string): Promise<ResearchExport | null> {
    const [row] = await this.db
      .select()
      .from(researchExports)
      .where(and(eq(researchExports.orgId, orgId), eq(researchExports.id, id)))
      .limit(1);
    return row ?? null;
  }
}

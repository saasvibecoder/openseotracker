import { and, asc, desc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import { nowSeconds } from '@/db/clock';
import {
  rankAlertEvents,
  rankAlertRules,
  rankExports,
  rankSnapshots,
  rankSerpItems,
  rankTrackingConfigs,
  rankTrackingSchedules,
  trackedCompetitors,
  trackedKeywords,
  type RankAlertEvent,
  type RankAlertRule,
  type RankExport,
  type RankSnapshot,
  type RankTrackingConfig,
  type RankTrackingSchedule,
  type TrackedCompetitor,
  type TrackedKeyword,
} from '@/db/schema';
import type { SerpItem } from '@/server/providers/types';

/** D1 persistence for the rank-tracking module. All reads are org-scoped. */

export interface NewRankConfig {
  id: string;
  orgId: string;
  projectId: string;
  name: string;
  targetDomain: string;
  locationCode: number;
  locationName: string;
  languageCode: string;
  deviceType: 'desktop' | 'mobile';
  frequency: 'daily' | 'weekly';
  observationDepth: number;
  createdBy: string;
  nextRunAt: number | null;
}

export class RankTrackingConfigRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewRankConfig): Promise<RankTrackingConfig> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(rankTrackingConfigs)
      .values({
        ...input,
        searchEngine: 'google',
        status: 'active',
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Failed to create tracking configuration');
    return row;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<RankTrackingConfig | null> {
    const [row] = await this.db
      .select()
      .from(rankTrackingConfigs)
      .where(and(eq(rankTrackingConfigs.orgId, orgId), eq(rankTrackingConfigs.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listByOrg(orgId: string, projectId?: string): Promise<RankTrackingConfig[]> {
    const conditions = [eq(rankTrackingConfigs.orgId, orgId)];
    if (projectId) conditions.push(eq(rankTrackingConfigs.projectId, projectId));
    return this.db
      .select()
      .from(rankTrackingConfigs)
      .where(and(...conditions))
      .orderBy(desc(rankTrackingConfigs.createdAt));
  }

  async update(
    orgId: string,
    id: string,
    patch: Partial<
      Pick<
        RankTrackingConfig,
        | 'name'
        | 'targetDomain'
        | 'locationCode'
        | 'locationName'
        | 'languageCode'
        | 'deviceType'
        | 'frequency'
        | 'observationDepth'
        | 'status'
        | 'nextRunAt'
      >
    >,
  ): Promise<RankTrackingConfig | null> {
    const [row] = await this.db
      .update(rankTrackingConfigs)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(rankTrackingConfigs.orgId, orgId), eq(rankTrackingConfigs.id, id)))
      .returning();
    return row ?? null;
  }

  async delete(orgId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(rankTrackingConfigs)
      .where(and(eq(rankTrackingConfigs.orgId, orgId), eq(rankTrackingConfigs.id, id)))
      .returning({ id: rankTrackingConfigs.id });
    return rows.length > 0;
  }

  /** Due active configs for the cron dispatcher. */
  async listDue(now: number, limit = 50): Promise<RankTrackingConfig[]> {
    return this.db
      .select()
      .from(rankTrackingConfigs)
      .where(and(eq(rankTrackingConfigs.status, 'active'), lte(rankTrackingConfigs.nextRunAt, now)))
      .orderBy(asc(rankTrackingConfigs.nextRunAt))
      .limit(limit);
  }

  async countKeywords(configId: string): Promise<number> {
    const rows = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(trackedKeywords)
      .where(eq(trackedKeywords.trackingConfigId, configId));
    return Number(rows[0]?.count ?? 0);
  }
}

export interface NewTrackedKeyword {
  id: string;
  orgId: string;
  projectId: string;
  trackingConfigId: string;
  keyword: string;
  normalizedKeyword: string;
  sourceResearchId: string | null;
  tags: string[];
}

export class TrackedKeywordRepository {
  constructor(private readonly db: Database) {}

  /** Idempotent insert: existing keywords in the same config are skipped. */
  async insertMany(
    inputs: NewTrackedKeyword[],
  ): Promise<{ inserted: TrackedKeyword[]; skipped: number }> {
    if (inputs.length === 0) return { inserted: [], skipped: 0 };
    const now = nowSeconds();
    const rows = await this.db
      .insert(trackedKeywords)
      .values(
        inputs.map((i) => ({
          ...i,
          status: 'active' as const,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing()
      .returning();
    return { inserted: rows, skipped: inputs.length - rows.length };
  }

  async findByIdInOrg(orgId: string, id: string): Promise<TrackedKeyword | null> {
    const [row] = await this.db
      .select()
      .from(trackedKeywords)
      .where(and(eq(trackedKeywords.orgId, orgId), eq(trackedKeywords.id, id)))
      .limit(1);
    return row ?? null;
  }

  async countByOrg(orgId: string): Promise<number> {
    const rows = await this.db
      .select({ id: trackedKeywords.id })
      .from(trackedKeywords)
      .where(eq(trackedKeywords.orgId, orgId));
    return rows.length;
  }

  async listByConfig(orgId: string, configId: string): Promise<TrackedKeyword[]> {
    return this.db
      .select()
      .from(trackedKeywords)
      .where(and(eq(trackedKeywords.orgId, orgId), eq(trackedKeywords.trackingConfigId, configId)))
      .orderBy(asc(trackedKeywords.keyword));
  }

  async listActiveByConfig(configId: string): Promise<TrackedKeyword[]> {
    return this.db
      .select()
      .from(trackedKeywords)
      .where(
        and(eq(trackedKeywords.trackingConfigId, configId), eq(trackedKeywords.status, 'active')),
      );
  }

  async updateStatus(
    orgId: string,
    id: string,
    status: 'active' | 'paused',
  ): Promise<TrackedKeyword | null> {
    const [row] = await this.db
      .update(trackedKeywords)
      .set({ status, updatedAt: nowSeconds() })
      .where(and(eq(trackedKeywords.orgId, orgId), eq(trackedKeywords.id, id)))
      .returning();
    return row ?? null;
  }

  async delete(orgId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(trackedKeywords)
      .where(and(eq(trackedKeywords.orgId, orgId), eq(trackedKeywords.id, id)))
      .returning({ id: trackedKeywords.id });
    return rows.length > 0;
  }

  async findExistingNormalized(configId: string, normalized: string[]): Promise<Set<string>> {
    if (normalized.length === 0) return new Set();
    const rows = await this.db
      .select({ normalizedKeyword: trackedKeywords.normalizedKeyword })
      .from(trackedKeywords)
      .where(
        and(
          eq(trackedKeywords.trackingConfigId, configId),
          inArray(trackedKeywords.normalizedKeyword, normalized),
        ),
      );
    return new Set(rows.map((r) => r.normalizedKeyword));
  }
}

export interface NewRankSnapshot {
  id: string;
  orgId: string;
  projectId: string;
  trackingConfigId: string;
  trackedKeywordId: string;
  observedAt: number;
  found: boolean;
  position: number | null;
  rankingUrl: string | null;
  rankingDomain: string | null;
  observationDepth: number;
  deviceType: string;
  locationCode: number;
  languageCode: string;
  provider: string;
  providerTaskId: string | null;
  providerCost: string | null;
  currency: string | null;
  status: 'success' | 'error';
  errorCode: string | null;
}

export class RankSnapshotRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewRankSnapshot, serpItems: SerpItem[]): Promise<RankSnapshot> {
    const [row] = await this.db
      .insert(rankSnapshots)
      .values({ ...input, createdAt: nowSeconds() })
      .returning();
    if (!row) throw new Error('Failed to create rank snapshot');
    if (serpItems.length > 0) {
      await this.db
        .insert(rankSerpItems)
        .values(
          serpItems.map((item) => ({
            id: crypto.randomUUID(),
            orgId: input.orgId,
            projectId: input.projectId,
            rankSnapshotId: row.id,
            position: item.position,
            resultType: item.type,
            title: item.title,
            url: item.url,
            domain: item.domain,
            description: item.description,
            additionalData: item.additionalData,
            createdAt: nowSeconds(),
          })),
        )
        .onConflictDoNothing();
    }
    return row;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<RankSnapshot | null> {
    const [row] = await this.db
      .select()
      .from(rankSnapshots)
      .where(and(eq(rankSnapshots.orgId, orgId), eq(rankSnapshots.id, id)))
      .limit(1);
    return row ?? null;
  }

  async listByKeyword(
    keywordId: string,
    options: { from?: number | undefined; to?: number | undefined } = {},
  ): Promise<RankSnapshot[]> {
    const conditions = [eq(rankSnapshots.trackedKeywordId, keywordId)];
    if (options.from) conditions.push(gte(rankSnapshots.observedAt, options.from));
    if (options.to) conditions.push(lte(rankSnapshots.observedAt, options.to));
    return this.db
      .select()
      .from(rankSnapshots)
      .where(and(...conditions))
      .orderBy(asc(rankSnapshots.observedAt));
  }

  /** Latest snapshot per keyword for a config (analytics "current position"). */
  async latestByConfig(configId: string): Promise<Map<string, RankSnapshot>> {
    const rows = await this.db
      .select()
      .from(rankSnapshots)
      .where(eq(rankSnapshots.trackingConfigId, configId))
      .orderBy(desc(rankSnapshots.observedAt));
    const latest = new Map<string, RankSnapshot>();
    for (const row of rows) {
      if (!latest.has(row.trackedKeywordId)) latest.set(row.trackedKeywordId, row);
    }
    return latest;
  }

  /** Second-latest snapshot per keyword (analytics "previous position"). */
  async previousByConfig(configId: string): Promise<Map<string, RankSnapshot>> {
    const rows = await this.db
      .select()
      .from(rankSnapshots)
      .where(eq(rankSnapshots.trackingConfigId, configId))
      .orderBy(desc(rankSnapshots.observedAt));
    const seen = new Set<string>();
    const previous = new Map<string, RankSnapshot>();
    for (const row of rows) {
      if (!seen.has(row.trackedKeywordId)) {
        seen.add(row.trackedKeywordId);
        continue;
      }
      if (!previous.has(row.trackedKeywordId)) previous.set(row.trackedKeywordId, row);
    }
    return previous;
  }

  async listByConfig(
    configId: string,
    options: { from?: number | undefined; to?: number | undefined } = {},
  ): Promise<RankSnapshot[]> {
    const conditions = [eq(rankSnapshots.trackingConfigId, configId)];
    if (options.from) conditions.push(gte(rankSnapshots.observedAt, options.from));
    if (options.to) conditions.push(lte(rankSnapshots.observedAt, options.to));
    return this.db
      .select()
      .from(rankSnapshots)
      .where(and(...conditions))
      .orderBy(desc(rankSnapshots.observedAt));
  }

  async listSerpItems(
    snapshotIds: string[],
  ): Promise<Map<string, (typeof rankSerpItems.$inferSelect)[]>> {
    const result = new Map<string, (typeof rankSerpItems.$inferSelect)[]>();
    if (snapshotIds.length === 0) return result;
    const rows = await this.db
      .select()
      .from(rankSerpItems)
      .where(inArray(rankSerpItems.rankSnapshotId, snapshotIds))
      .orderBy(asc(rankSerpItems.position));
    for (const row of rows) {
      const list = result.get(row.rankSnapshotId) ?? [];
      list.push(row);
      result.set(row.rankSnapshotId, list);
    }
    return result;
  }

  /** The most recent successful snapshot for a keyword before a given time. */
  async latestBefore(keywordId: string, before: number): Promise<RankSnapshot | null> {
    const rows = await this.db
      .select()
      .from(rankSnapshots)
      .where(
        and(
          eq(rankSnapshots.trackedKeywordId, keywordId),
          eq(rankSnapshots.status, 'success'),
          lte(rankSnapshots.observedAt, before),
        ),
      )
      .orderBy(desc(rankSnapshots.observedAt))
      .limit(1);
    return rows[0] ?? null;
  }
}

export class TrackedCompetitorRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    orgId: string;
    projectId: string;
    trackingConfigId: string;
    domain: string;
    displayName: string | null;
  }): Promise<TrackedCompetitor | null> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(trackedCompetitors)
      .values({
        ...input,
        id: crypto.randomUUID(),
        status: 'active',
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async listByConfig(orgId: string, configId: string): Promise<TrackedCompetitor[]> {
    return this.db
      .select()
      .from(trackedCompetitors)
      .where(
        and(eq(trackedCompetitors.orgId, orgId), eq(trackedCompetitors.trackingConfigId, configId)),
      )
      .orderBy(asc(trackedCompetitors.domain));
  }

  async delete(orgId: string, id: string): Promise<boolean> {
    const rows = await this.db
      .delete(trackedCompetitors)
      .where(and(eq(trackedCompetitors.orgId, orgId), eq(trackedCompetitors.id, id)))
      .returning({ id: trackedCompetitors.id });
    return rows.length > 0;
  }

  async findByIdInOrg(orgId: string, id: string): Promise<TrackedCompetitor | null> {
    const [row] = await this.db
      .select()
      .from(trackedCompetitors)
      .where(and(eq(trackedCompetitors.orgId, orgId), eq(trackedCompetitors.id, id)))
      .limit(1);
    return row ?? null;
  }
}

export class RankAlertRepository {
  constructor(private readonly db: Database) {}

  async createRule(input: {
    orgId: string;
    projectId: string;
    trackingConfigId: string;
    trackedKeywordId: string | null;
    alertType: RankAlertRule['alertType'];
    threshold: number | null;
  }): Promise<RankAlertRule> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(rankAlertRules)
      .values({ ...input, id: crypto.randomUUID(), enabled: true, createdAt: now, updatedAt: now })
      .returning();
    if (!row) throw new Error('Failed to create alert rule');
    return row;
  }

  async listRulesByConfig(orgId: string, configId: string): Promise<RankAlertRule[]> {
    return this.db
      .select()
      .from(rankAlertRules)
      .where(and(eq(rankAlertRules.orgId, orgId), eq(rankAlertRules.trackingConfigId, configId)))
      .orderBy(desc(rankAlertRules.createdAt));
  }

  async findRule(orgId: string, id: string): Promise<RankAlertRule | null> {
    const [row] = await this.db
      .select()
      .from(rankAlertRules)
      .where(and(eq(rankAlertRules.orgId, orgId), eq(rankAlertRules.id, id)))
      .limit(1);
    return row ?? null;
  }

  async updateRule(
    orgId: string,
    id: string,
    patch: { enabled?: boolean | undefined; threshold?: number | null | undefined },
  ): Promise<RankAlertRule | null> {
    const [row] = await this.db
      .update(rankAlertRules)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(rankAlertRules.orgId, orgId), eq(rankAlertRules.id, id)))
      .returning();
    return row ?? null;
  }

  /** Deduplicated event insert: the unique index makes re-delivery a no-op. */
  async createEvent(input: {
    orgId: string;
    projectId: string;
    alertRuleId: string;
    trackedKeywordId: string;
    rankSnapshotId: string;
    eventType: string;
    previousPosition: number | null;
    currentPosition: number | null;
    message: string;
  }): Promise<RankAlertEvent | null> {
    const [row] = await this.db
      .insert(rankAlertEvents)
      .values({ ...input, id: crypto.randomUUID(), acknowledgedAt: null, createdAt: nowSeconds() })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async listEventsByConfig(
    orgId: string,
    configId: string,
    limit = 100,
  ): Promise<RankAlertEvent[]> {
    const rows = await this.db
      .select({ event: rankAlertEvents })
      .from(rankAlertEvents)
      .innerJoin(rankAlertRules, eq(rankAlertEvents.alertRuleId, rankAlertRules.id))
      .where(and(eq(rankAlertEvents.orgId, orgId), eq(rankAlertRules.trackingConfigId, configId)))
      .orderBy(desc(rankAlertEvents.createdAt))
      .limit(limit);
    return rows.map((r) => r.event);
  }

  async listEventsByRules(ruleIds: string[]): Promise<RankAlertEvent[]> {
    if (ruleIds.length === 0) return [];
    return this.db
      .select()
      .from(rankAlertEvents)
      .where(inArray(rankAlertEvents.alertRuleId, ruleIds))
      .orderBy(desc(rankAlertEvents.createdAt))
      .limit(200);
  }

  async findEvent(orgId: string, id: string): Promise<RankAlertEvent | null> {
    const [row] = await this.db
      .select()
      .from(rankAlertEvents)
      .where(and(eq(rankAlertEvents.orgId, orgId), eq(rankAlertEvents.id, id)))
      .limit(1);
    return row ?? null;
  }

  async acknowledge(orgId: string, id: string): Promise<RankAlertEvent | null> {
    const [row] = await this.db
      .update(rankAlertEvents)
      .set({ acknowledgedAt: nowSeconds() })
      .where(and(eq(rankAlertEvents.orgId, orgId), eq(rankAlertEvents.id, id)))
      .returning();
    return row ?? null;
  }

  async enabledRulesForConfig(configId: string): Promise<RankAlertRule[]> {
    return this.db
      .select()
      .from(rankAlertRules)
      .where(and(eq(rankAlertRules.trackingConfigId, configId), eq(rankAlertRules.enabled, true)));
  }
}

export interface NewRankExport {
  id: string;
  orgId: string;
  projectId: string;
  userId: string;
  trackingConfigId: string;
  fileName: string;
}

export class RankExportRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewRankExport): Promise<RankExport> {
    const [row] = await this.db
      .insert(rankExports)
      .values({
        ...input,
        format: 'csv',
        status: 'pending',
        createdAt: nowSeconds(),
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
      .update(rankExports)
      .set({ status: 'completed', storageKey, rowCount, fileSize, completedAt: nowSeconds() })
      .where(eq(rankExports.id, id));
  }

  async findByIdInOrg(orgId: string, id: string): Promise<RankExport | null> {
    const [row] = await this.db
      .select()
      .from(rankExports)
      .where(and(eq(rankExports.orgId, orgId), eq(rankExports.id, id)))
      .limit(1);
    return row ?? null;
  }
}

export class RankScheduleRepository {
  constructor(private readonly db: Database) {}

  async upsert(input: {
    orgId: string;
    projectId: string;
    trackingConfigId: string;
    frequency: 'daily' | 'weekly';
    nextRunAt: number;
    status?: 'scheduled' | 'paused';
  }): Promise<RankTrackingSchedule> {
    const now = nowSeconds();
    const existing = await this.db
      .select()
      .from(rankTrackingSchedules)
      .where(eq(rankTrackingSchedules.trackingConfigId, input.trackingConfigId))
      .limit(1);
    if (existing[0]) {
      const [row] = await this.db
        .update(rankTrackingSchedules)
        .set({
          nextRunAt: input.nextRunAt,
          frequency: input.frequency,
          status: input.status ?? existing[0].status,
          updatedAt: now,
        })
        .where(eq(rankTrackingSchedules.id, existing[0].id))
        .returning();
      if (row) return row;
    }
    const [row] = await this.db
      .insert(rankTrackingSchedules)
      .values({
        id: crypto.randomUUID(),
        orgId: input.orgId,
        projectId: input.projectId,
        trackingConfigId: input.trackingConfigId,
        frequency: input.frequency,
        nextRunAt: input.nextRunAt,
        status: input.status ?? 'scheduled',
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    if (!row) throw new Error('Failed to create schedule');
    return row;
  }

  async findByConfigId(configId: string): Promise<RankTrackingSchedule | null> {
    const [row] = await this.db
      .select()
      .from(rankTrackingSchedules)
      .where(eq(rankTrackingSchedules.trackingConfigId, configId))
      .limit(1);
    return row ?? null;
  }

  async markRun(id: string, nextRunAt: number): Promise<void> {
    await this.db
      .update(rankTrackingSchedules)
      .set({ lastRunAt: nowSeconds(), nextRunAt, updatedAt: nowSeconds() })
      .where(eq(rankTrackingSchedules.id, id));
  }

  async listDue(now: number, limit = 50): Promise<RankTrackingSchedule[]> {
    return this.db
      .select()
      .from(rankTrackingSchedules)
      .where(
        and(
          eq(rankTrackingSchedules.status, 'scheduled'),
          lte(rankTrackingSchedules.nextRunAt, now),
        ),
      )
      .orderBy(asc(rankTrackingSchedules.nextRunAt))
      .limit(limit);
  }
}

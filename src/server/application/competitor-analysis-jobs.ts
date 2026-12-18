/**
 * Competitor analysis job executors (Phase 4).
 *
 * The heavy provider work runs asynchronously on the jobs worker. Each runner
 * is org/project-scoped by its inputs (which come from the job row, never the
 * payload), calls the shared Phase 2 DataForSEO adapter, records
 * provider-reported usage only, and persists immutable snapshots.
 */

import type { Cache } from '@/server/infrastructure/cache';
import { buildCacheKey } from '@/server/infrastructure/cache';
import type { StorageAdapter } from '@/server/infrastructure/storage';
import type {
  CompetitorConfigRepository,
  CompetitorDomainRepository,
  CompetitorExportRepository,
  AnalysisRunRepository,
  DiscoveryResultRepository,
  DiscoveryRunRepository,
  DomainSnapshotRepository,
  GapRepository,
  KeywordSnapshotRepository,
  OpportunityRepository,
} from '@/server/infrastructure/db/competitor-analysis-repository';
import {
  type NewDomainSnapshot,
  type NewKeywordGap,
  type NewKeywordSnapshot,
} from '@/server/infrastructure/db/competitor-analysis-repository';
import type { ProviderUsageRepository } from '@/server/infrastructure/db/keyword-research-repository';
import {
  canonicalKeyword,
  classifyKeywordCategory,
  opportunityScore,
  positionDifference,
  providerCacheKey,
  OPPORTUNITY_SCORE_VERSION,
} from '@/server/domain/competitor-analysis';
import { NotFoundError } from '@/server/domain/errors';
import { assertCan } from '@/server/domain/authorization';
import type { Principal } from '@/server/domain/principal';
import type {
  CompetitorAnalysisProvider,
  NormalizedCompetitor,
  NormalizedDomainOverview,
  ProviderError,
} from '@/server/providers/types';
import {
  COMPETITOR_JOB_TYPES,
  CompetitorProviderRequiredError,
  parseCompetitorSettings,
  takeCompetitorUsage,
} from './competitor-analysis-service';
import type { JobService } from './job-service';
import type { CompetitorAnalysisConfig } from '@/db/schema';

export interface CompetitorAnalysisDeps {
  provider: CompetitorAnalysisProvider | null;
  configs: CompetitorConfigRepository;
  domains: CompetitorDomainRepository;
  discoveryRuns: DiscoveryRunRepository;
  discoveryResults: DiscoveryResultRepository;
  domainSnapshots: DomainSnapshotRepository;
  keywordSnapshots: KeywordSnapshotRepository;
  runs: AnalysisRunRepository;
  gaps: GapRepository;
  opportunities: OpportunityRepository;
  exports: CompetitorExportRepository;
  usage: ProviderUsageRepository;
  cache: Cache | null;
  storage: StorageAdapter | null;
}

export interface RunnerInput {
  orgId: string;
  projectId: string;
  configId: string;
  analysisRunId: string;
}

/** Provider codes worth a bounded queue retry; others fail the run outright. */
const RETRIABLE_PROVIDER_CODES = new Set([
  'PROVIDER_TIMEOUT',
  'PROVIDER_UNAVAILABLE',
  'RATE_LIMITED',
]);

async function withProvider<T>(
  deps: CompetitorAnalysisDeps,
  run: (provider: CompetitorAnalysisProvider) => Promise<T>,
): Promise<T> {
  if (!deps.provider) throw new CompetitorProviderRequiredError();
  return run(deps.provider);
}

function isProviderError(error: unknown): error is ProviderError {
  return error instanceof Error && error.name === 'ProviderError';
}

/**
 * Shared failure handling: records the error usage event, fails the run(s)
 * and rethrows only when the queue should retry the job.
 */
async function failRun(
  deps: CompetitorAnalysisDeps,
  input: RunnerInput,
  error: unknown,
  endpoint: string,
  operationType: string,
  extraFailedRunIds: string[] = [],
): Promise<never> {
  const providerError = isProviderError(error) ? error : null;
  await deps.usage.create({
    orgId: input.orgId,
    projectId: input.projectId,
    userId: null,
    endpoint,
    requestId: null,
    operationType,
    requestedCount: null,
    returnedCount: null,
    providerCost: null,
    currency: null,
    durationMs: null,
    status: 'error',
    errorCode: providerError?.code ?? null,
  });
  await deps.runs.markFailed(input.analysisRunId, providerError?.code ?? 'INTERNAL_ERROR');
  for (const id of extraFailedRunIds)
    await deps.runs.markFailed(id, providerError?.code ?? 'INTERNAL_ERROR');
  if (providerError && RETRIABLE_PROVIDER_CODES.has(providerError.code)) throw error;
  throw error instanceof Error ? error : new Error(String(error));
}

function usageSummary(
  usage: { cost: number | null; currency: string; durationMs: number } | null,
): {
  providerCost: string | null;
  currency: string | null;
} {
  if (!usage) return { providerCost: null, currency: null };
  return {
    providerCost: usage.cost !== null && usage.cost !== undefined ? String(usage.cost) : null,
    currency: usage.currency ?? null,
  };
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

export class CompetitorDiscoveryRunner {
  constructor(private readonly deps: CompetitorAnalysisDeps) {}

  async execute(input: RunnerInput & { discoveryRunId: string }): Promise<{ resultCount: number }> {
    const config = await this.deps.configs.findByIdInOrg(input.orgId, input.configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const settings = parseCompetitorSettings(config.settings);
    try {
      await this.deps.runs.markRunning(input.analysisRunId);
      await this.deps.discoveryRuns.markRunning(
        input.discoveryRunId,
        this.deps.provider?.name ?? null,
      );
      const competitors = await withProvider(this.deps, (provider) =>
        provider.discoverCompetitors({
          targetDomain: config.targetDomain,
          locationCode: config.locationCode,
          languageCode: config.languageCode,
          limit: settings.discoveryLimit,
          excludeDomains: [config.targetDomain],
        }),
      );
      const usage = takeCompetitorUsage(this.deps.provider);

      const inserted = await this.deps.discoveryResults.insertMany(
        dedupeByDomain(competitors).map((competitor) => ({
          id: crypto.randomUUID(),
          orgId: input.orgId,
          projectId: input.projectId,
          discoveryRunId: input.discoveryRunId,
          analysisConfigId: config.id,
          domain: competitor.domain,
          metrics: competitor.metrics as unknown as Record<string, unknown> | null,
          relevanceStatus: 'pending' as const,
        })),
      );

      await this.deps.discoveryRuns.markCompleted(input.discoveryRunId, {
        resultCount: inserted,
        providerCost: usageSummary(usage).providerCost,
        currency: usageSummary(usage).currency,
      });
      await this.deps.runs.markCompleted(input.analysisRunId, {
        resultSummary: { resultCount: inserted, provider: this.deps.provider?.name ?? null },
        ...usageSummary(usage),
      });
      await this.deps.usage.create({
        orgId: input.orgId,
        projectId: input.projectId,
        userId: null,
        endpoint: usage?.endpoint ?? '/dataforseo_labs/google/competitors_domain/live',
        requestId: null,
        operationType: 'competitor_discovery',
        requestedCount: settings.discoveryLimit,
        returnedCount: competitors.length,
        providerCost: usageSummary(usage).providerCost,
        currency: usageSummary(usage).currency,
        durationMs: usage?.durationMs ?? null,
        status: 'success',
        errorCode: null,
      });
      return { resultCount: inserted };
    } catch (error) {
      if (error instanceof CompetitorProviderRequiredError) {
        await this.deps.runs.markFailed(input.analysisRunId, 'PROVIDER_NOT_CONFIGURED');
        await this.deps.discoveryRuns.markFailed(input.discoveryRunId, 'PROVIDER_NOT_CONFIGURED');
        throw error;
      }
      return failRun(
        this.deps,
        input,
        error,
        '/dataforseo_labs/google/competitors_domain/live',
        'competitor_discovery',
        [input.discoveryRunId],
      );
    }
  }
}

function dedupeByDomain(competitors: NormalizedCompetitor[]): NormalizedCompetitor[] {
  const seen = new Set<string>();
  const out: NormalizedCompetitor[] = [];
  for (const competitor of competitors) {
    const domain = competitor.domain.toLowerCase();
    if (seen.has(domain)) continue;
    seen.add(domain);
    out.push(competitor);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Domain comparison (overview metrics)
// ---------------------------------------------------------------------------

export class DomainOverviewRunner {
  constructor(private readonly deps: CompetitorAnalysisDeps) {}

  async execute(
    input: RunnerInput & { competitorIds: string[] | null; forceRefresh: boolean },
  ): Promise<{ domains: number; fetched: number; cached: number }> {
    const config = await this.deps.configs.findByIdInOrg(input.orgId, input.configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const settings = parseCompetitorSettings(config.settings);
    try {
      const targets = await this.resolveDomains(config, input.competitorIds);
      await this.deps.runs.markRunning(input.analysisRunId);

      let fetched = 0;
      let cached = 0;
      for (const domain of targets) {
        const fresh = !input.forceRefresh
          ? await this.freshSnapshot(config, domain, settings.cacheTtlSeconds)
          : null;
        if (fresh) {
          cached += 1;
          continue;
        }
        const overview = await withProvider(this.deps, (provider) =>
          provider.getDomainRankOverview({
            targetDomain: domain,
            locationCode: config.locationCode,
            languageCode: config.languageCode,
          }),
        );
        const usage = takeCompetitorUsage(this.deps.provider);
        await this.deps.domainSnapshots.create(this.toSnapshot(config, input, domain, overview));
        await this.deps.usage.create({
          orgId: input.orgId,
          projectId: input.projectId,
          userId: null,
          endpoint: usage?.endpoint ?? '/dataforseo_labs/google/domain_rank_overview/live',
          requestId: null,
          operationType: 'competitor_domain_overview',
          requestedCount: 1,
          returnedCount: 1,
          ...usageSummary(usage),
          durationMs: usage?.durationMs ?? null,
          status: 'success',
          errorCode: null,
        });
        await this.writeCache(config, domain, overview, settings.cacheTtlSeconds);
        fetched += 1;
      }

      await this.deps.runs.markCompleted(input.analysisRunId, {
        resultSummary: { domains: targets.length, fetched, cached },
        providerCost: null,
        currency: null,
      });
      return { domains: targets.length, fetched, cached };
    } catch (error) {
      if (error instanceof CompetitorProviderRequiredError) {
        await this.deps.runs.markFailed(input.analysisRunId, 'PROVIDER_NOT_CONFIGURED');
        throw error;
      }
      return failRun(
        this.deps,
        input,
        error,
        '/dataforseo_labs/google/domain_rank_overview/live',
        'competitor_domain_overview',
      );
    }
  }

  private async resolveDomains(
    config: CompetitorAnalysisConfig,
    competitorIds: string[] | null,
  ): Promise<string[]> {
    if (competitorIds && competitorIds.length > 0) {
      const domains: string[] = [];
      for (const id of competitorIds) {
        const row = await this.deps.domains.findByIdInOrg(config.orgId, id);
        if (row && row.analysisConfigId === config.id) domains.push(row.domain);
      }
      return [config.targetDomain, ...domains];
    }
    const monitored = await this.deps.domains.listMonitored(config.id);
    return [config.targetDomain, ...monitored.map((row) => row.domain)];
  }

  /** D1 freshness cache: reuse the latest snapshot if it is within the TTL. */
  private async freshSnapshot(
    config: CompetitorAnalysisConfig,
    domain: string,
    ttlSeconds: number,
  ) {
    if (ttlSeconds <= 0) return null;
    const rows = await this.deps.domainSnapshots.listByDomain(config.id, domain);
    const latest = rows[rows.length - 1];
    if (!latest || latest.sourceType !== 'openseotracker') return null;
    const now = Math.floor(Date.now() / 1000);
    if (now - latest.retrievedAt > ttlSeconds) return null;
    return latest;
  }

  private toSnapshot(
    config: CompetitorAnalysisConfig,
    input: RunnerInput,
    domain: string,
    overview: NormalizedDomainOverview,
  ): NewDomainSnapshot {
    const metrics = overview.metrics;
    return {
      id: crypto.randomUUID(),
      orgId: input.orgId,
      projectId: input.projectId,
      analysisConfigId: config.id,
      competitorDomainId: null,
      domain,
      locationCode: config.locationCode,
      languageCode: config.languageCode,
      organicKeywordCount: metrics?.organicKeywordCount ?? null,
      organicEstimatedTraffic: metrics?.organicEstimatedTraffic ?? null,
      organicPositionDistribution: metrics?.organicDistribution ?? null,
      paidKeywordCount: metrics?.paidKeywordCount ?? null,
      paidEstimatedTraffic: metrics?.paidEstimatedTraffic ?? null,
      estimatedPaidTrafficCost: metrics?.paidTrafficCost ?? null,
      sourceType: 'openseotracker',
      provider: this.deps.provider?.name ?? null,
      providerObservedAt: overview.retrievedAt,
      providerTaskId: null,
    };
  }

  private async writeCache(
    config: CompetitorAnalysisConfig,
    domain: string,
    overview: unknown,
    ttlSeconds: number,
  ): Promise<void> {
    if (!this.deps.cache || ttlSeconds <= 0) return;
    await this.deps.cache.set(
      buildCacheKey(
        config.orgId,
        providerCacheKey({
          provider: this.deps.provider?.name ?? 'dataforseo',
          endpoint: 'domain_rank_overview',
          domain,
          locationCode: config.locationCode,
          languageCode: config.languageCode,
        }),
      ),
      overview,
      Math.max(ttlSeconds, 60),
    );
  }
}

// ---------------------------------------------------------------------------
// Ranked-keyword collection (target or one competitor)
// ---------------------------------------------------------------------------

export class KeywordCollectionRunner {
  constructor(private readonly deps: CompetitorAnalysisDeps) {}

  async execute(
    input: RunnerInput & { domain: string },
  ): Promise<{ keywordCount: number; pages: number }> {
    const config = await this.deps.configs.findByIdInOrg(input.orgId, input.configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const settings = parseCompetitorSettings(config.settings);
    try {
      await this.deps.runs.markRunning(input.analysisRunId);
      const { count, pages, usage } = await this.collect(config, input, input.domain, settings);
      await this.deps.runs.markCompleted(input.analysisRunId, {
        resultSummary: { domain: input.domain, keywordCount: count, pages },
        ...usageSummary(usage),
      });
      return { keywordCount: count, pages };
    } catch (error) {
      if (error instanceof CompetitorProviderRequiredError) {
        await this.deps.runs.markFailed(input.analysisRunId, 'PROVIDER_NOT_CONFIGURED');
        throw error;
      }
      return failRun(
        this.deps,
        input,
        error,
        '/dataforseo_labs/google/ranked_keywords/live',
        'competitor_ranked_keywords',
      );
    }
  }

  /** Paged collection with bounded total (settings.keywordCollectionLimit). */
  async collect(
    config: CompetitorAnalysisConfig,
    input: RunnerInput,
    domain: string,
    settings: ReturnType<typeof parseCompetitorSettings>,
  ): Promise<{
    count: number;
    pages: number;
    usage: { cost: number | null; currency: string; durationMs: number } | null;
  }> {
    const pageSize = 100;
    const maxKeywords = settings.keywordCollectionLimit;
    const seen = new Set<string>();
    let pages = 0;
    let lastUsage: { cost: number | null; currency: string; durationMs: number } | null = null;

    for (let offset = 0; offset < maxKeywords; offset += pageSize) {
      const items = await withProvider(this.deps, (provider) =>
        provider.getRankedKeywords({
          targetDomain: domain,
          locationCode: config.locationCode,
          languageCode: config.languageCode,
          limit: Math.min(pageSize, maxKeywords - offset),
          offset,
          maxRank: settings.minRankingPosition,
          ...(settings.minSearchVolume > 0 ? { minSearchVolume: settings.minSearchVolume } : {}),
        }),
      );
      const usage = takeCompetitorUsage(this.deps.provider);
      if (usage) lastUsage = usage;
      pages += 1;

      const rows: NewKeywordSnapshot[] = [];
      for (const item of items) {
        const normalized = canonicalKeyword(item.keyword);
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);
        rows.push({
          id: crypto.randomUUID(),
          orgId: input.orgId,
          projectId: input.projectId,
          analysisConfigId: config.id,
          competitorDomainId: await this.competitorId(config, domain),
          domain,
          keywordId: null,
          keyword: item.keyword.trim(),
          normalizedKeyword: normalized,
          locationCode: config.locationCode,
          languageCode: config.languageCode,
          organicPosition: item.position,
          rankingUrl: item.rankingUrl,
          searchVolume: item.searchVolume,
          cpc: item.cpc !== null ? String(item.cpc) : null,
          competition: item.competitionLevel,
          searchIntent: item.searchIntent,
          estimatedTraffic: item.estimatedTraffic,
          sourceType: 'openseotracker',
          providerObservedAt: item.retrievedAt,
          providerTaskId: null,
        });
      }
      await this.deps.keywordSnapshots.createMany(rows);
      await this.deps.usage.create({
        orgId: input.orgId,
        projectId: input.projectId,
        userId: null,
        endpoint: usage?.endpoint ?? '/dataforseo_labs/google/ranked_keywords/live',
        requestId: null,
        operationType: 'competitor_ranked_keywords',
        requestedCount: Math.min(pageSize, maxKeywords - offset),
        returnedCount: items.length,
        ...usageSummary(usage),
        durationMs: usage?.durationMs ?? null,
        status: 'success',
        errorCode: null,
      });
      if (items.length < Math.min(pageSize, maxKeywords - offset)) break;
    }
    return { count: seen.size, pages, usage: lastUsage };
  }

  private async competitorId(
    config: CompetitorAnalysisConfig,
    domain: string,
  ): Promise<string | null> {
    if (domain === config.targetDomain) return null;
    const row = await this.deps.domains.findByConfigAndDomain(config.id, domain);
    return row?.id ?? null;
  }
}

// ---------------------------------------------------------------------------
// Keyword gap analysis
// ---------------------------------------------------------------------------

export class KeywordGapRunner {
  constructor(private readonly deps: CompetitorAnalysisDeps) {}

  async execute(
    input: RunnerInput & { competitorIds: string[] | null; collectMissing: boolean },
  ): Promise<{
    competitors: number;
    gaps: number;
    opportunities: number;
    countsByCategory: Record<string, number>;
  }> {
    const config = await this.deps.configs.findByIdInOrg(input.orgId, input.configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const settings = parseCompetitorSettings(config.settings);
    try {
      await this.deps.runs.markRunning(input.analysisRunId);
      const monitored = await this.deps.domains.listMonitored(config.id);
      const selected =
        input.competitorIds && input.competitorIds.length > 0
          ? monitored.filter((row) => input.competitorIds?.includes(row.id))
          : monitored;

      const collection = new KeywordCollectionRunner(this.deps);
      const targetRows = await this.deps.keywordSnapshots.listByDomain(
        config.id,
        config.targetDomain,
      );
      if (targetRows.length === 0 && input.collectMissing) {
        await collection.collect(config, input, config.targetDomain, settings);
      }

      const targetMap = await this.latestPerKeyword(config.id, config.targetDomain);
      let totalGaps = 0;
      let opportunitiesCreated = 0;
      const counts: Record<string, number> = {};

      for (const competitor of selected) {
        const competitorRows = await this.deps.keywordSnapshots.listByDomain(
          config.id,
          competitor.domain,
        );
        if (competitorRows.length === 0 && input.collectMissing) {
          await collection.collect(config, input, competitor.domain, settings);
        }
        const competitorMap = await this.latestPerKeyword(config.id, competitor.domain);

        const unionKeywords = new Set<string>([...targetMap.keys(), ...competitorMap.keys()]);
        const rows: NewKeywordGap[] = [];
        const opportunities: Parameters<OpportunityRepository['upsert']>[0][] = [];

        for (const normalized of unionKeywords) {
          const target = targetMap.get(normalized) ?? null;
          const comp = competitorMap.get(normalized) ?? null;
          const category = classifyKeywordCategory(
            target ? { position: target.organicPosition, url: target.rankingUrl } : null,
            comp ? { position: comp.organicPosition, url: comp.rankingUrl } : null,
          );
          if (!category) continue;
          counts[category] = (counts[category] ?? 0) + 1;

          const searchVolume = target?.searchVolume ?? comp?.searchVolume ?? null;
          const cpc = target?.cpc ?? comp?.cpc ?? null;
          const searchIntent = target?.searchIntent ?? comp?.searchIntent ?? null;
          const targetPosition = target?.organicPosition ?? null;
          const competitorPosition = comp?.organicPosition ?? null;
          const competing =
            (await this.competingCompetitors(config.id, normalized, competitor.domain)) ?? null;
          const scored = opportunityScore({
            searchVolume,
            cpc: cpc !== null ? Number(cpc) || null : null,
            searchIntent,
            targetPosition,
            competitorPosition,
            competingCompetitors: competing,
          });

          const gapId = crypto.randomUUID();
          rows.push({
            id: gapId,
            orgId: input.orgId,
            projectId: input.projectId,
            analysisRunId: input.analysisRunId,
            analysisConfigId: config.id,
            keywordId: target?.keywordId ?? comp?.keywordId ?? null,
            targetDomain: config.targetDomain,
            competitorDomain: competitor.domain,
            keyword: (target?.keyword ?? comp?.keyword ?? normalized).trim(),
            normalizedKeyword: normalized,
            keywordCategory: category,
            targetPosition,
            competitorPosition,
            searchVolume,
            cpc,
            searchIntent,
            positionDifference: positionDifference(targetPosition, competitorPosition),
            opportunityScore: scored.score,
            scoreVersion: scored.version,
          });

          if (category === 'missing' || category === 'shared') {
            opportunities.push({
              id: crypto.randomUUID(),
              orgId: input.orgId,
              projectId: input.projectId,
              analysisConfigId: config.id,
              keywordId: target?.keywordId ?? comp?.keywordId ?? null,
              keyword: (target?.keyword ?? comp?.keyword ?? normalized).trim(),
              sourceCompetitorDomainId: competitor.id,
              opportunityType: scored.suggestedType,
              opportunityScore: scored.score,
              scoreVersion: OPPORTUNITY_SCORE_VERSION,
            });
          }
        }

        await this.deps.gaps.insertMany(rows);
        for (const opportunity of opportunities) {
          const created = await this.deps.opportunities.upsert(opportunity);
          if (created) opportunitiesCreated += 1;
        }
        totalGaps += rows.length;
      }

      await this.deps.runs.markCompleted(input.analysisRunId, {
        resultSummary: {
          competitors: selected.length,
          gaps: totalGaps,
          opportunities: opportunitiesCreated,
          countsByCategory: counts,
        },
        providerCost: null,
        currency: null,
      });
      return {
        competitors: selected.length,
        gaps: totalGaps,
        opportunities: opportunitiesCreated,
        countsByCategory: counts,
      };
    } catch (error) {
      if (error instanceof CompetitorProviderRequiredError) {
        await this.deps.runs.markFailed(input.analysisRunId, 'PROVIDER_NOT_CONFIGURED');
        throw error;
      }
      return failRun(
        this.deps,
        input,
        error,
        '/dataforseo_labs/google/ranked_keywords/live',
        'competitor_keyword_gap',
      );
    }
  }

  private async latestPerKeyword(analysisConfigId: string, domain: string) {
    const rows = await this.deps.keywordSnapshots.listByDomain(analysisConfigId, domain);
    const latest = new Map<string, (typeof rows)[number]>();
    for (const row of rows) {
      if (!latest.has(row.normalizedKeyword)) latest.set(row.normalizedKeyword, row);
    }
    return latest;
  }

  /** How many *other* monitored competitors rank for the same keyword. */
  private async competingCompetitors(
    analysisConfigId: string,
    normalizedKeyword: string,
    excludeDomain: string,
  ): Promise<number | null> {
    const rows = await this.deps.keywordSnapshots.listByConfig(analysisConfigId);
    const seenDomains = new Set<string>();
    for (const row of rows) {
      if (row.normalizedKeyword !== normalizedKeyword) continue;
      if (row.organicPosition === null) continue;
      if (row.domain === excludeDomain) continue;
      seenDomains.add(row.domain);
    }
    return seenDomains.size;
  }
}

// ---------------------------------------------------------------------------
// Historical metrics (provider-supplied, provenance-tagged)
// ---------------------------------------------------------------------------

export class HistoricalRunner {
  constructor(private readonly deps: CompetitorAnalysisDeps) {}

  async execute(
    input: RunnerInput & { competitorIds: string[] | null },
  ): Promise<{ domains: number; points: number }> {
    const config = await this.deps.configs.findByIdInOrg(input.orgId, input.configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    try {
      const overview = new DomainOverviewRunner(this.deps);
      const targets = await overview['resolveDomains'](config, input.competitorIds);
      await this.deps.runs.markRunning(input.analysisRunId);

      let points = 0;
      for (const domain of targets) {
        const history = await withProvider(this.deps, (provider) =>
          provider.getHistoricalRankOverview({
            targetDomain: domain,
            locationCode: config.locationCode,
            languageCode: config.languageCode,
          }),
        );
        for (const point of history) {
          const usage = takeCompetitorUsage(this.deps.provider);
          await this.deps.domainSnapshots.create({
            id: crypto.randomUUID(),
            orgId: input.orgId,
            projectId: input.projectId,
            analysisConfigId: config.id,
            competitorDomainId: null,
            domain,
            locationCode: config.locationCode,
            languageCode: config.languageCode,
            organicKeywordCount: point.metrics?.organicKeywordCount ?? null,
            organicEstimatedTraffic: point.metrics?.organicEstimatedTraffic ?? null,
            organicPositionDistribution: point.metrics?.organicDistribution ?? null,
            paidKeywordCount: point.metrics?.paidKeywordCount ?? null,
            paidEstimatedTraffic: point.metrics?.paidEstimatedTraffic ?? null,
            estimatedPaidTrafficCost: point.metrics?.paidTrafficCost ?? null,
            sourceType: 'provider_historical',
            provider: this.deps.provider?.name ?? null,
            providerObservedAt: monthToSeconds(point.year, point.month),
            providerTaskId: null,
          });
          if (usage) points += 0;
          points += 1;
        }
        const usage = takeCompetitorUsage(this.deps.provider);
        await this.deps.usage.create({
          orgId: input.orgId,
          projectId: input.projectId,
          userId: null,
          endpoint: usage?.endpoint ?? '/dataforseo_labs/google/historical_rank_overview/live',
          requestId: null,
          operationType: 'competitor_historical',
          requestedCount: null,
          returnedCount: history.length,
          ...usageSummary(usage),
          durationMs: usage?.durationMs ?? null,
          status: 'success',
          errorCode: null,
        });
      }
      await this.deps.runs.markCompleted(input.analysisRunId, {
        resultSummary: { domains: targets.length, points },
        providerCost: null,
        currency: null,
      });
      return { domains: targets.length, points };
    } catch (error) {
      if (error instanceof CompetitorProviderRequiredError) {
        await this.deps.runs.markFailed(input.analysisRunId, 'PROVIDER_NOT_CONFIGURED');
        throw error;
      }
      return failRun(
        this.deps,
        input,
        error,
        '/dataforseo_labs/google/historical_rank_overview/live',
        'competitor_historical',
      );
    }
  }
}

function monthToSeconds(year: number, month: number): number {
  return Math.floor(Date.UTC(year, month - 1, 1) / 1000);
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export type CompetitorExportType =
  | 'discovered_competitors'
  | 'domain_comparison'
  | 'keyword_gaps'
  | 'shared_keywords'
  | 'competitor_keywords'
  | 'opportunities'
  | 'historical_metrics';

const INLINE_EXPORT_ROW_LIMIT = 1000;

export class CompetitorExportRunner {
  constructor(private readonly deps: CompetitorAnalysisDeps) {}

  async execute(
    input: RunnerInput & {
      exportId: string;
      exportType: CompetitorExportType;
      analysisRunId: string | null;
    },
  ): Promise<{ rowCount: number; storageKey: string | null }> {
    const record = await this.deps.exports.findByIdInOrg(input.orgId, input.exportId);
    if (!record) throw new NotFoundError('Export not found');
    const config = await this.deps.configs.findByIdInOrg(input.orgId, record.analysisConfigId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    try {
      await this.deps.runs.markRunning(input.analysisRunId);
      const { csv, rowCount } = await this.buildCsv(config, record.exportType, input.analysisRunId);
      const fileName = `competitor-${record.exportType}-${config.targetDomain}-${new Date().toISOString().slice(0, 10)}.csv`;

      if (rowCount <= INLINE_EXPORT_ROW_LIMIT) {
        await this.deps.exports.markCompleted(record.id, {
          storageKey: null,
          fileName,
          rowCount,
          fileSize: csv.length,
        });
        await this.deps.runs.markCompleted(input.analysisRunId, {
          resultSummary: { exportType: record.exportType, rowCount, storage: 'inline' },
          providerCost: null,
          currency: null,
        });
        return { rowCount, storageKey: null };
      }
      if (!this.deps.storage) throw new Error('Object storage is not configured for large exports');
      const key = `org/${input.orgId}/project/${input.projectId}/competitor-exports/${record.id}.csv`;
      await this.deps.storage.put(key, csv, 'text/csv; charset=utf-8');
      await this.deps.exports.markCompleted(record.id, {
        storageKey: key,
        fileName,
        rowCount,
        fileSize: csv.length,
      });
      await this.deps.runs.markCompleted(input.analysisRunId, {
        resultSummary: { exportType: record.exportType, rowCount, storage: 'r2' },
        providerCost: null,
        currency: null,
      });
      return { rowCount, storageKey: key };
    } catch (error) {
      await this.deps.exports.markFailed(record.id);
      await this.deps.runs.markFailed(input.analysisRunId, 'EXPORT_FAILED');
      throw error;
    }
  }

  async buildCsv(
    config: CompetitorAnalysisConfig,
    exportType: CompetitorExportType,
    analysisRunId: string | null,
  ): Promise<{ csv: string; rowCount: number }> {
    switch (exportType) {
      case 'discovered_competitors': {
        const runs = await this.deps.discoveryRuns.listByConfig(config.id, 1);
        const latestRun = runs[0];
        const results = latestRun ? await this.deps.discoveryResults.listByRun(latestRun.id) : [];
        const lines = [
          'Domain,Review Status,Organic Keywords,Organic Traffic Estimate,Discovered At',
        ];
        for (const row of results) {
          const metrics = row.metrics as {
            organicKeywordCount?: number | null;
            organicEstimatedTraffic?: number | null;
          } | null;
          lines.push(
            [
              escapeCsv(row.domain),
              escapeCsv(row.relevanceStatus),
              escapeCsv(
                metrics?.organicKeywordCount != null ? String(metrics.organicKeywordCount) : '',
              ),
              escapeCsv(
                metrics?.organicEstimatedTraffic != null
                  ? String(metrics.organicEstimatedTraffic)
                  : '',
              ),
              escapeCsv(new Date(row.createdAt * 1000).toISOString()),
            ].join(','),
          );
        }
        return { csv: finishCsv(lines), rowCount: results.length };
      }
      case 'domain_comparison': {
        const latest = await this.deps.domainSnapshots.latestByDomain(config.id);
        const lines = [
          'Domain,Source,Organic Keywords,Organic Traffic Estimate,Paid Keywords,Retrieved At',
        ];
        const sorted = [...latest.values()].sort((a, b) => a.domain.localeCompare(b.domain));
        for (const row of sorted) {
          lines.push(
            [
              escapeCsv(row.domain),
              escapeCsv(row.sourceType),
              escapeCsv(num(row.organicKeywordCount)),
              escapeCsv(num(row.organicEstimatedTraffic)),
              escapeCsv(num(row.paidKeywordCount)),
              escapeCsv(new Date(row.retrievedAt * 1000).toISOString()),
            ].join(','),
          );
        }
        return { csv: finishCsv(lines), rowCount: sorted.length };
      }
      case 'keyword_gaps':
      case 'shared_keywords': {
        const runs = await this.deps.runs.listByConfig(config.id, 50);
        const gapRun =
          (analysisRunId && runs.find((run) => run.id === analysisRunId)) ||
          runs.find((run) => run.runType === 'keyword_gap' && run.status === 'completed') ||
          null;
        if (!gapRun)
          return {
            csv: finishCsv([
              'Target Domain,Competitor Domain,Keyword,Category,Target Position,Competitor Position,Search Volume,Opportunity Score',
            ]),
            rowCount: 0,
          };
        const category = exportType === 'shared_keywords' ? ('shared' as const) : undefined;
        const rows = await this.deps.gaps.listByRun(gapRun.id, category);
        const lines = [
          'Target Domain,Competitor Domain,Keyword,Category,Target Position,Competitor Position,Search Volume,Opportunity Score',
        ];
        for (const row of rows) {
          lines.push(
            [
              escapeCsv(row.targetDomain),
              escapeCsv(row.competitorDomain),
              escapeCsv(row.keyword),
              escapeCsv(row.keywordCategory),
              escapeCsv(num(row.targetPosition)),
              escapeCsv(num(row.competitorPosition)),
              escapeCsv(num(row.searchVolume)),
              escapeCsv(num(row.opportunityScore)),
            ].join(','),
          );
        }
        return { csv: finishCsv(lines), rowCount: rows.length };
      }
      case 'competitor_keywords': {
        const rows = await this.deps.keywordSnapshots.listByConfig(config.id);
        const lines = [
          'Domain,Keyword,Position,Ranking URL,Search Volume,CPC,Search Intent,Source,Retrieved At',
        ];
        for (const row of rows.slice(0, 10_000)) {
          lines.push(
            [
              escapeCsv(row.domain),
              escapeCsv(row.keyword),
              escapeCsv(num(row.organicPosition)),
              escapeCsv(row.rankingUrl ?? ''),
              escapeCsv(num(row.searchVolume)),
              escapeCsv(row.cpc ?? ''),
              escapeCsv(row.searchIntent ?? ''),
              escapeCsv(row.sourceType),
              escapeCsv(new Date(row.retrievedAt * 1000).toISOString()),
            ].join(','),
          );
        }
        return { csv: finishCsv(lines), rowCount: Math.min(rows.length, 10_000) };
      }
      case 'opportunities': {
        const rows = await this.deps.opportunities.listByConfig(config.id);
        const lines = ['Keyword,Type,Score,Status,Priority,Source Competitor,Created At'];
        for (const row of rows) {
          lines.push(
            [
              escapeCsv(row.keyword),
              escapeCsv(row.opportunityType),
              escapeCsv(num(row.opportunityScore)),
              escapeCsv(row.status),
              escapeCsv(num(row.priority)),
              escapeCsv(row.sourceCompetitorDomainId ?? ''),
              escapeCsv(new Date(row.createdAt * 1000).toISOString()),
            ].join(','),
          );
        }
        return { csv: finishCsv(lines), rowCount: rows.length };
      }
      case 'historical_metrics': {
        const rows = await this.deps.domainSnapshots.listByConfig(config.id, 5000);
        const historical = rows.filter((row) => row.sourceType === 'provider_historical');
        const lines = ['Domain,Year Month,Organic Keywords,Organic Traffic Estimate,Observed At'];
        for (const row of historical) {
          const observed = row.providerObservedAt
            ? new Date(row.providerObservedAt * 1000).toISOString().slice(0, 7)
            : '';
          lines.push(
            [
              escapeCsv(row.domain),
              escapeCsv(observed),
              escapeCsv(num(row.organicKeywordCount)),
              escapeCsv(num(row.organicEstimatedTraffic)),
              escapeCsv(observed),
            ].join(','),
          );
        }
        return { csv: finishCsv(lines), rowCount: historical.length };
      }
    }
  }
}

function num(value: number | null | undefined): string {
  return value !== null && value !== undefined ? String(value) : '';
}

function finishCsv(lines: string[]): string {
  return `${lines.join('\r\n')}\r\n`;
}

function escapeCsv(value: string): string {
  if (/[",\r\n]/.test(value) || value.startsWith(' ') || value.endsWith(' ')) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  if (value.startsWith('=')) return `'${value}`;
  return value;
}

// ---------------------------------------------------------------------------
// Export download (R2 object or inline regeneration — never a provider call)
// ---------------------------------------------------------------------------

export class CompetitorExportDownloadService {
  constructor(private readonly deps: CompetitorAnalysisDeps) {}

  async download(
    principal: Principal,
    orgId: string,
    exportId: string,
  ): Promise<{ fileName: string; csv: string }> {
    assertCan(principal, orgId, 'project:read');
    const record = await this.deps.exports.findByIdInOrg(orgId, exportId);
    if (!record) throw new NotFoundError('Export not found');
    if (record.status !== 'completed') {
      throw new NotFoundError('Export is not ready yet');
    }
    if (record.storageKey && this.deps.storage) {
      const obj = await this.deps.storage.get(record.storageKey);
      if (!obj) throw new NotFoundError('Export file is no longer available');
      const csv = typeof obj.body === 'string' ? obj.body : await new Response(obj.body).text();
      return { fileName: record.fileName ?? 'competitor-export.csv', csv };
    }
    const config = await this.deps.configs.findByIdInOrg(orgId, record.analysisConfigId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const runner = new CompetitorExportRunner(this.deps);
    const { csv } = await runner.buildCsv(config, record.exportType, record.analysisRunId);
    return { fileName: record.fileName ?? 'competitor-export.csv', csv };
  }
}

// ---------------------------------------------------------------------------
// Executor registration (job row → runner; payload IDs validated)
// ---------------------------------------------------------------------------

function requireStrings<K extends string>(payload: unknown, keys: K[]): Record<K, string> {
  const source = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<
    string,
    unknown
  >;
  const out = {} as Record<K, string>;
  for (const key of keys) {
    const value = source[key];
    if (typeof value !== 'string' || value.length === 0) {
      throw new Error(`Invalid job payload: "${key}" is required`);
    }
    out[key] = value;
  }
  return out;
}

export function registerCompetitorAnalysisExecutors(
  jobs: JobService,
  deps: CompetitorAnalysisDeps,
): void {
  const discovery = new CompetitorDiscoveryRunner(deps);
  const overview = new DomainOverviewRunner(deps);
  const collection = new KeywordCollectionRunner(deps);
  const gap = new KeywordGapRunner(deps);
  const historical = new HistoricalRunner(deps);
  const exportRunner = new CompetitorExportRunner(deps);

  jobs.registerExecutor(COMPETITOR_JOB_TYPES.discovery, async (payload, job) => {
    const p = requireStrings(payload, ['configId', 'analysisRunId', 'discoveryRunId']);
    await discovery.execute({
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      configId: p.configId,
      analysisRunId: p.analysisRunId,
      discoveryRunId: p.discoveryRunId,
    });
  });

  jobs.registerExecutor(COMPETITOR_JOB_TYPES.domainOverview, async (payload, job) => {
    const p = requireStrings(payload, ['configId', 'analysisRunId']);
    const source = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<
      string,
      unknown
    >;
    const competitorIds = Array.isArray(source.competitorIds)
      ? source.competitorIds.filter((id): id is string => typeof id === 'string')
      : null;
    await overview.execute({
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      configId: p.configId,
      analysisRunId: p.analysisRunId,
      competitorIds,
      forceRefresh: source.forceRefresh === true,
    });
  });

  jobs.registerExecutor(COMPETITOR_JOB_TYPES.keywordCollection, async (payload, job) => {
    const p = requireStrings(payload, ['configId', 'analysisRunId', 'domain']);
    await collection.execute({
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      configId: p.configId,
      analysisRunId: p.analysisRunId,
      domain: p.domain,
    });
  });

  jobs.registerExecutor(COMPETITOR_JOB_TYPES.keywordGap, async (payload, job) => {
    const p = requireStrings(payload, ['configId', 'analysisRunId']);
    const source = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<
      string,
      unknown
    >;
    const competitorIds = Array.isArray(source.competitorIds)
      ? source.competitorIds.filter((id): id is string => typeof id === 'string')
      : null;
    await gap.execute({
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      configId: p.configId,
      analysisRunId: p.analysisRunId,
      competitorIds,
      collectMissing: source.collectMissing !== false,
    });
  });

  jobs.registerExecutor(COMPETITOR_JOB_TYPES.historical, async (payload, job) => {
    const p = requireStrings(payload, ['configId', 'analysisRunId']);
    const source = (typeof payload === 'object' && payload !== null ? payload : {}) as Record<
      string,
      unknown
    >;
    const competitorIds = Array.isArray(source.competitorIds)
      ? source.competitorIds.filter((id): id is string => typeof id === 'string')
      : null;
    await historical.execute({
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      configId: p.configId,
      analysisRunId: p.analysisRunId,
      competitorIds,
    });
  });

  jobs.registerExecutor(COMPETITOR_JOB_TYPES.export, async (payload, job) => {
    const p = requireStrings(payload, ['configId', 'analysisRunId', 'exportId', 'exportType']);
    await exportRunner.execute({
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      configId: p.configId,
      analysisRunId: p.analysisRunId,
      exportId: p.exportId,
      exportType: p.exportType as CompetitorExportType,
    });
  });
}

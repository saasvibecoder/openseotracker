/**
 * Rank tracking application services (Phase 3).
 *
 * The same services serve the HTTP handlers, the queue executor, and the
 * cron dispatcher. All persistence is org/project-scoped; provider calls go
 * through the Phase 2 `KeywordResearchProvider` interface (no second HTTP
 * client, no second authentication path).
 */

import { ConflictError, DomainError, NotFoundError, ValidationError } from '@/server/domain/errors';
import { assertCan } from '@/server/domain/authorization';
import type { Principal } from '@/server/domain/principal';
import { locationName as geoLocationName } from '@/lib/geo';
import {
  detectRankPosition,
  extractCompetitorPositions,
  extractSerpFeatures,
  normalizeDomain,
  positionChange,
} from '@/server/domain/rank-detection';
import type {
  RankAlertRepository,
  RankExportRepository,
  RankScheduleRepository,
  RankSnapshotRepository,
  RankTrackingConfigRepository,
  TrackedCompetitorRepository,
  TrackedKeywordRepository,
} from '@/server/infrastructure/db/rank-tracking-repository';
import type {
  KeywordResearchRepository,
  ProviderUsageRepository,
} from '@/server/infrastructure/db/keyword-research-repository';
import type { JobService } from './job-service';
import type { ProjectService } from './project-service';
import type { StorageAdapter } from '@/server/infrastructure/storage';
import type { KeywordResearchProvider, ProviderError } from '@/server/providers/types';
import type { Reservation, UsageService } from '@/server/application/usage-service';
import type { RankAlertRule, RankExport as RankExportRecord } from '@/db/schema';

export const RANK_CHECK_JOB_TYPE = 'rank.check';

const FREQUENCY_SECONDS: Record<'daily' | 'weekly', number> = {
  daily: 86_400,
  weekly: 604_800,
};

export function normalizeKeyword(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function nextRunAt(frequency: 'daily' | 'weekly', from: number): number {
  return from + FREQUENCY_SECONDS[frequency];
}

/** Safe user-facing message for provider failures (mirrors Phase 2 wording). */
export function rankProviderMessage(error: ProviderError): string {
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'DataForSEO authentication failed. Check the provider credentials configured by the administrator.';
    case 'INSUFFICIENT_BALANCE':
      return 'The provider account has insufficient balance. Contact the administrator.';
    case 'RATE_LIMITED':
      return 'The provider is rate limiting requests. Try again shortly.';
    case 'PROVIDER_TIMEOUT':
    case 'PROVIDER_UNAVAILABLE':
      return 'The provider is temporarily unavailable. The check will be retried.';
    default:
      return 'The rank check failed because of a provider error.';
  }
}

interface ProviderUsageSource {
  takeLastUsage?: () => {
    endpoint: string;
    cost: number | null;
    currency: string;
    durationMs: number;
  } | null;
}

function takeUsage(provider: KeywordResearchProvider): {
  endpoint: string;
  cost: number | null;
  currency: string;
  durationMs: number;
} | null {
  return (provider as ProviderUsageSource).takeLastUsage?.() ?? null;
}

export class ProviderRequiredError extends DomainError {
  constructor() {
    super(
      'The rank tracking provider is not configured. Ask the administrator to set the DataForSEO credentials.',
    );
    this.name = 'ProviderRequiredError';
  }
}

// ---------------------------------------------------------------------------
// Configuration management
// ---------------------------------------------------------------------------

export interface CreateConfigInput {
  orgId: string;
  projectId: string;
  name: string;
  targetDomain: string;
  locationCode: number;
  languageCode: string;
  deviceType: 'desktop' | 'mobile';
  frequency: 'daily' | 'weekly';
  observationDepth: number;
}

export class RankConfigService {
  constructor(
    private readonly configs: RankTrackingConfigRepository,
    private readonly schedules: RankScheduleRepository,
    private readonly projects: ProjectService,
  ) {}

  async create(principal: Principal, input: CreateConfigInput) {
    assertCan(principal, input.orgId, 'project:create');
    const project = await this.projects.get(principal, input.orgId, input.projectId);
    const domain = normalizeDomain(input.targetDomain);
    if (!domain) throw new ValidationError('Target domain is not a valid hostname');
    if (input.observationDepth < 10 || input.observationDepth > 700) {
      throw new ValidationError('Observation depth must be between 10 and 700');
    }
    const now = Math.floor(Date.now() / 1000);
    const firstRun = now + FREQUENCY_SECONDS[input.frequency];
    const config = await this.configs.create({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      projectId: project.id,
      name: input.name.trim(),
      targetDomain: domain,
      locationCode: input.locationCode,
      locationName: geoLocationName(input.locationCode),
      languageCode: input.languageCode,
      deviceType: input.deviceType,
      frequency: input.frequency,
      observationDepth: input.observationDepth,
      createdBy: principal.userId,
      nextRunAt: firstRun,
    });
    await this.schedules.upsert({
      orgId: input.orgId,
      projectId: project.id,
      trackingConfigId: config.id,
      frequency: input.frequency,
      nextRunAt: firstRun,
    });
    return config;
  }

  async list(principal: Principal, orgId: string, projectId?: string | undefined) {
    assertCan(principal, orgId, 'project:read');
    if (projectId) await this.projects.get(principal, orgId, projectId);
    return this.configs.listByOrg(orgId, projectId);
  }

  async get(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    return config;
  }

  async update(
    principal: Principal,
    orgId: string,
    configId: string,
    patch: {
      name?: string | undefined;
      targetDomain?: string | undefined;
      locationCode?: number | undefined;
      languageCode?: string | undefined;
      deviceType?: 'desktop' | 'mobile' | undefined;
      frequency?: 'daily' | 'weekly' | undefined;
      observationDepth?: number | undefined;
    },
  ) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.get(principal, orgId, configId);
    const update: Record<string, unknown> = {};
    if (patch.name !== undefined) update.name = patch.name.trim();
    if (patch.targetDomain !== undefined) {
      const domain = normalizeDomain(patch.targetDomain);
      if (!domain) throw new ValidationError('Target domain is not a valid hostname');
      update.targetDomain = domain;
    }
    if (patch.locationCode !== undefined) {
      update.locationCode = patch.locationCode;
      update.locationName = geoLocationName(patch.locationCode);
    }
    if (patch.languageCode !== undefined) update.languageCode = patch.languageCode;
    if (patch.deviceType !== undefined) update.deviceType = patch.deviceType;
    if (patch.frequency !== undefined) update.frequency = patch.frequency;
    if (patch.observationDepth !== undefined) {
      if (patch.observationDepth < 10 || patch.observationDepth > 700) {
        throw new ValidationError('Observation depth must be between 10 and 700');
      }
      update.observationDepth = patch.observationDepth;
    }
    const updated = await this.configs.update(orgId, config.id, update);
    if (patch.frequency !== undefined) {
      const schedule = await this.schedules.findByConfigId(config.id);
      const base = schedule?.nextRunAt ?? Math.floor(Date.now() / 1000);
      await this.schedules.upsert({
        orgId,
        projectId: config.projectId,
        trackingConfigId: config.id,
        frequency: patch.frequency,
        nextRunAt: base,
      });
    }
    return updated;
  }

  async setStatus(
    principal: Principal,
    orgId: string,
    configId: string,
    status: 'active' | 'paused',
  ) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.get(principal, orgId, configId);
    const updated = await this.configs.update(orgId, config.id, { status });
    await this.schedules.upsert({
      orgId,
      projectId: config.projectId,
      trackingConfigId: config.id,
      frequency: config.frequency,
      nextRunAt:
        config.nextRunAt ?? Math.floor(Date.now() / 1000) + FREQUENCY_SECONDS[config.frequency],
      status: status === 'active' ? 'scheduled' : 'paused',
    });
    return updated;
  }

  async delete(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:create');
    await this.get(principal, orgId, configId);
    return this.configs.delete(orgId, configId);
  }
}

// ---------------------------------------------------------------------------
// Tracked keyword management
// ---------------------------------------------------------------------------

export class TrackedKeywordService {
  constructor(
    private readonly configs: RankTrackingConfigRepository,
    private readonly keywords: TrackedKeywordRepository,
    private readonly snapshots: RankSnapshotRepository,
    private readonly researches: KeywordResearchRepository,
    private readonly projects: ProjectService,
    private readonly quota?: UsageService,
  ) {}

  async add(
    principal: Principal,
    orgId: string,
    configId: string,
    keywords: string[],
    tags: string[],
    sourceResearchId: string | null = null,
  ) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');

    const seen = new Set<string>();
    const inputs = [] as {
      id: string;
      orgId: string;
      projectId: string;
      trackingConfigId: string;
      keyword: string;
      normalizedKeyword: string;
      sourceResearchId: string | null;
      tags: string[];
    }[];
    for (const raw of keywords) {
      const keyword = raw.trim();
      const normalized = normalizeKeyword(keyword);
      if (keyword.length < 1 || keyword.length > 200) {
        throw new ValidationError('Keywords must be 1–200 characters');
      }
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      inputs.push({
        id: crypto.randomUUID(),
        orgId,
        projectId: config.projectId,
        trackingConfigId: config.id,
        keyword,
        normalizedKeyword: normalized,
        sourceResearchId,
        tags,
      });
    }
    if (inputs.length === 0) throw new ValidationError('No keywords supplied');
    const existing = await this.keywords.findExistingNormalized(
      config.id,
      inputs.map((i) => i.normalizedKeyword),
    );
    const fresh = inputs.filter((i) => !existing.has(i.normalizedKeyword));
    if (this.quota && fresh.length > 0) {
      const entitlements = await this.quota.resolveEntitlements(orgId);
      const current = await this.keywords.countByOrg(orgId);
      this.quota.enforceCountLimit('tracked_keywords', current, fresh.length, entitlements);
    }
    const { inserted, skipped } = await this.keywords.insertMany(fresh);
    return { inserted, skipped: skipped + (inputs.length - fresh.length) };
  }

  async importFromResearch(
    principal: Principal,
    orgId: string,
    configId: string,
    researchId: string,
    limit = 100,
  ) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    const research = await this.researches.findByIdInOrg(orgId, researchId);
    if (!research) throw new NotFoundError('Research not found');
    if (research.researchType === 'serp') {
      throw new ValidationError('SERP research sessions cannot be imported as tracked keywords');
    }
    const results = await this.researches.listResults(researchId);
    const keywords = results.slice(0, limit).map((r) => r.keyword);
    return this.add(principal, orgId, configId, keywords, [], research.id);
  }

  async list(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    const rows = await this.keywords.listByConfig(orgId, config.id);
    const latest = await this.snapshots.latestByConfig(config.id);
    const previous = await this.snapshots.previousByConfig(config.id);
    return rows.map((keyword) => {
      const current = latest.get(keyword.id) ?? null;
      const prev = previous.get(keyword.id) ?? null;
      return {
        keyword,
        current: current
          ? {
              found: current.found,
              position: current.position,
              rankingUrl: current.rankingUrl,
              observedAt: current.observedAt,
              status: current.status,
            }
          : null,
        previousPosition: prev?.position ?? null,
        change: current && prev ? positionChange(prev.position, current.position) : null,
      };
    });
  }

  async setStatus(
    principal: Principal,
    orgId: string,
    keywordId: string,
    status: 'active' | 'paused',
  ) {
    assertCan(principal, orgId, 'project:create');
    const updated = await this.keywords.updateStatus(orgId, keywordId, status);
    if (!updated) throw new NotFoundError('Tracked keyword not found');
    return updated;
  }

  async delete(principal: Principal, orgId: string, keywordId: string) {
    assertCan(principal, orgId, 'project:create');
    const deleted = await this.keywords.delete(orgId, keywordId);
    if (!deleted) throw new NotFoundError('Tracked keyword not found');
    return { ok: true };
  }

  async history(
    principal: Principal,
    orgId: string,
    keywordId: string,
    options: { from?: number | undefined; to?: number | undefined },
  ) {
    assertCan(principal, orgId, 'project:read');
    const keyword = await this.keywords.findByIdInOrg(orgId, keywordId);
    if (!keyword) throw new NotFoundError('Tracked keyword not found');
    const snapshots = await this.snapshots.listByKeyword(keyword.id, {
      from: options.from,
      to: options.to,
    });
    const positions = snapshots.filter(
      (s) => s.status === 'success' && s.found && s.position !== null,
    );
    return {
      keyword,
      snapshots,
      bestPosition: positions.length ? Math.min(...positions.map((s) => s.position!)) : null,
      worstPosition: positions.length ? Math.max(...positions.map((s) => s.position!)) : null,
      firstPosition: positions.length ? positions[0]!.position : null,
    };
  }
}

// ---------------------------------------------------------------------------
// Rank checks
// ---------------------------------------------------------------------------

export interface RankCheckOutcome {
  snapshotId: string;
  found: boolean;
  position: number | null;
  previousPosition: number | null;
  change: number | null;
  competitorObservations: { domain: string; bestPosition: number; rankingUrl: string | null }[];
  alertsCreated: number;
  serpFeatures: string[];
}

export class RankCheckService {
  constructor(
    private readonly provider: KeywordResearchProvider | null,
    private readonly configs: RankTrackingConfigRepository,
    private readonly keywords: TrackedKeywordRepository,
    private readonly snapshots: RankSnapshotRepository,
    private readonly competitors: TrackedCompetitorRepository,
    private readonly alerts: RankAlertRepository,
    private readonly usage: ProviderUsageRepository,
    private readonly quota?: UsageService,
  ) {}

  /** Shared by the HTTP "check now" endpoint and the queue executor. */
  async execute(input: {
    orgId: string;
    projectId: string;
    configId: string;
    keywordId: string;
    userId: string | null;
  }): Promise<RankCheckOutcome> {
    if (!this.provider) throw new ProviderRequiredError();
    const config = await this.configs.findByIdInOrg(input.orgId, input.configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    const projectId = config.projectId;
    const keyword = await this.keywords.findByIdInOrg(input.orgId, input.keywordId);
    if (!keyword || keyword.trackingConfigId !== config.id) {
      throw new NotFoundError('Tracked keyword not found in this configuration');
    }

    let rankCheckReservation: Reservation | null = null;
    if (this.quota) {
      rankCheckReservation = await this.quota.reserve(input.orgId, 'rank_checks', 1, {
        idempotencyKey: `rank-check:quota:${input.configId}:${input.keywordId}:${Math.floor(Date.now() / 60000)}`,
      });
    }

    let serp: Awaited<ReturnType<KeywordResearchProvider['getSerp']>>;
    try {
      serp = await this.provider.getSerp({
        keyword: keyword.keyword,
        locationCode: config.locationCode,
        languageCode: config.languageCode,
        device: config.deviceType,
        depth: config.observationDepth,
      });
      if (this.quota && rankCheckReservation)
        await this.quota.commit(input.orgId, rankCheckReservation);
    } catch (error) {
      if (this.quota && rankCheckReservation)
        await this.quota.release(input.orgId, rankCheckReservation);
      throw error;
    }
    const usageInfo = takeUsage(this.provider);

    const previous = await this.snapshots.latestBefore(keyword.id, Math.floor(Date.now() / 1000));
    const detection = detectRankPosition(serp.items, config.targetDomain, {
      depth: config.observationDepth,
    });
    const competitorDomains = new Set(
      (await this.competitors.listByConfig(input.orgId, config.id)).map((c) => c.domain),
    );
    const competitorObservations = extractCompetitorPositions(serp.items, config.targetDomain, {
      depth: config.observationDepth,
    }).filter((o) => competitorDomains.size === 0 || competitorDomains.has(o.domain));

    const observedAt = Math.floor(Date.now() / 1000);
    const snapshot = await this.snapshots.create(
      {
        id: crypto.randomUUID(),
        orgId: input.orgId,
        projectId,
        trackingConfigId: config.id,
        trackedKeywordId: keyword.id,
        observedAt,
        found: detection.found,
        position: detection.position,
        rankingUrl: detection.rankingUrl,
        rankingDomain: detection.rankingDomain,
        observationDepth: config.observationDepth,
        deviceType: config.deviceType,
        locationCode: config.locationCode,
        languageCode: config.languageCode,
        provider: this.provider.name,
        providerTaskId: null,
        providerCost:
          usageInfo?.cost !== null && usageInfo?.cost !== undefined ? String(usageInfo.cost) : null,
        currency: usageInfo?.currency ?? null,
        status: 'success',
        errorCode: null,
      },
      serp.items,
    );

    await this.usage.create({
      orgId: input.orgId,
      projectId,
      userId: input.userId,
      endpoint: usageInfo?.endpoint ?? '/serp/google/organic/live/advanced',
      requestId: null,
      operationType: 'rank_check',
      requestedCount: 1,
      returnedCount: serp.items.length,
      providerCost:
        usageInfo?.cost !== null && usageInfo?.cost !== undefined ? String(usageInfo.cost) : null,
      currency: usageInfo?.currency ?? null,
      durationMs: usageInfo?.durationMs ?? null,
      status: 'success',
      errorCode: null,
    });

    const alertsCreated = await this.evaluateAlerts({
      config,
      keywordId: keyword.id,
      keywordText: keyword.keyword,
      snapshotId: snapshot.id,
      detection,
      previous,
      competitorObservations,
    });

    return {
      snapshotId: snapshot.id,
      found: detection.found,
      position: detection.position,
      previousPosition: previous?.position ?? null,
      change: positionChange(previous?.position ?? null, detection.position),
      competitorObservations,
      alertsCreated,
      serpFeatures: extractSerpFeatures(serp.items),
    };
  }

  /** Evaluates enabled alert rules; the event unique index prevents duplicates. */
  private async evaluateAlerts(input: {
    config: { orgId: string; projectId: string; id: string; targetDomain: string };
    keywordId: string;
    keywordText: string;
    snapshotId: string;
    detection: { found: boolean; position: number | null };
    previous: { found: boolean; position: number | null } | null;
    competitorObservations: { domain: string; bestPosition: number }[];
  }): Promise<number> {
    const rules = await this.alerts.enabledRulesForConfig(input.config.id);
    if (rules.length === 0) return 0;
    const prev = input.previous;
    const cur = input.detection;
    let created = 0;

    for (const rule of rules) {
      if (rule.trackedKeywordId !== null && rule.trackedKeywordId !== input.keywordId) continue;
      let fired: {
        eventType: string;
        message: string;
        previousPosition: number | null;
        currentPosition: number | null;
      } | null = null;
      const threshold = rule.threshold ?? 3;

      switch (rule.alertType) {
        case 'position_gained':
          if (
            prev?.position != null &&
            cur.position != null &&
            prev.position - cur.position >= threshold
          ) {
            fired = {
              eventType: 'position_gained',
              message: `"${input.keywordText}" improved from ${prev.position} to ${cur.position}`,
              previousPosition: prev.position,
              currentPosition: cur.position,
            };
          }
          break;
        case 'position_lost':
          if (
            prev?.position != null &&
            cur.position != null &&
            cur.position - prev.position >= threshold
          ) {
            fired = {
              eventType: 'position_lost',
              message: `"${input.keywordText}" dropped from ${prev.position} to ${cur.position}`,
              previousPosition: prev.position,
              currentPosition: cur.position,
            };
          }
          break;
        case 'entered_top_3':
          if (
            cur.position != null &&
            cur.position <= 3 &&
            (prev?.position == null || prev.position > 3)
          ) {
            fired = {
              eventType: 'entered_top_3',
              message: `"${input.keywordText}" entered the top 3 (position ${cur.position})`,
              previousPosition: prev?.position ?? null,
              currentPosition: cur.position,
            };
          }
          break;
        case 'entered_top_10':
          if (
            cur.position != null &&
            cur.position <= 10 &&
            (prev?.position == null || prev.position > 10)
          ) {
            fired = {
              eventType: 'entered_top_10',
              message: `"${input.keywordText}" entered the top 10 (position ${cur.position})`,
              previousPosition: prev?.position ?? null,
              currentPosition: cur.position,
            };
          }
          break;
        case 'dropped_out_top_10':
          if (
            prev?.position != null &&
            prev.position <= 10 &&
            (cur.position == null || cur.position > 10)
          ) {
            fired = {
              eventType: 'dropped_out_top_10',
              message: `"${input.keywordText}" dropped out of the top 10`,
              previousPosition: prev.position,
              currentPosition: cur.position,
            };
          }
          break;
        case 'domain_not_found':
          if (!cur.found && prev?.found === true) {
            fired = {
              eventType: 'domain_not_found',
              message: `"${input.keywordText}" is no longer ranking for ${input.config.targetDomain}`,
              previousPosition: prev.position,
              currentPosition: null,
            };
          }
          break;
        case 'competitor_overtook': {
          const target = cur.position;
          const overtook =
            target != null
              ? input.competitorObservations.find((o) => o.bestPosition < target)
              : input.competitorObservations[0];
          if (overtook) {
            fired = {
              eventType: 'competitor_overtook',
              message: `${overtook.domain} outranks ${input.config.targetDomain} on "${input.keywordText}" (${overtook.bestPosition} vs ${target ?? 'not found'})`,
              previousPosition: prev?.position ?? null,
              currentPosition: target,
            };
          }
          break;
        }
      }

      if (!fired) continue;
      const event = await this.alerts.createEvent({
        orgId: input.config.orgId,
        projectId: input.config.projectId,
        alertRuleId: rule.id,
        trackedKeywordId: input.keywordId,
        rankSnapshotId: input.snapshotId,
        eventType: fired.eventType,
        previousPosition: fired.previousPosition,
        currentPosition: fired.currentPosition,
        message: fired.message,
      });
      if (event) created += 1;
    }
    return created;
  }
}

// ---------------------------------------------------------------------------
// Scheduling (cron side)
// ---------------------------------------------------------------------------

export class RankSchedulingService {
  constructor(
    private readonly configs: RankTrackingConfigRepository,
    private readonly keywords: TrackedKeywordRepository,
    private readonly schedules: RankScheduleRepository,
    private readonly jobs: JobService,
  ) {}

  /**
   * Cron task body: discover due configurations and enqueue one job per due
   * keyword. Duplicate-dispatch prevention comes from the job idempotency key
   * (`rank-check:<config>:<keyword>:<scheduledFor>`) plus the schedule row
   * being advanced before dispatch completes.
   */
  async dispatchDue(now: number): Promise<{ dispatched: number; configs: number }> {
    const dueSchedules = await this.schedules.listDue(now);
    let dispatched = 0;
    const touchedConfigs = new Set<string>();

    for (const schedule of dueSchedules) {
      const config = await this.configs.findByIdInOrg(schedule.orgId, schedule.trackingConfigId);
      if (!config || config.status !== 'active') {
        await this.schedules.markRun(schedule.id, nextRunAt(config?.frequency ?? 'daily', now));
        continue;
      }
      const keywords = await this.keywords.listActiveByConfig(config.id);
      for (const keyword of keywords) {
        const idempotencyKey = `rank-check:${config.id}:${keyword.id}:${schedule.nextRunAt}`;
        const { job } = await this.jobs.createJob({
          type: RANK_CHECK_JOB_TYPE,
          orgId: config.orgId,
          projectId: config.projectId,
          payload: {
            configId: config.id,
            keywordId: keyword.id,
            scheduledFor: schedule.nextRunAt,
          },
          idempotencyKey,
          maxAttempts: 3,
        });
        if (job.status === 'pending') {
          await this.jobs.dispatch(job);
          dispatched += 1;
        }
        touchedConfigs.add(config.id);
      }
      await this.schedules.markRun(schedule.id, nextRunAt(config.frequency, schedule.nextRunAt));
      await this.configs.update(config.orgId, config.id, {
        nextRunAt: nextRunAt(config.frequency, schedule.nextRunAt),
      });
    }
    return { dispatched, configs: touchedConfigs.size };
  }
}

// ---------------------------------------------------------------------------
// Analytics
// ---------------------------------------------------------------------------

export interface ConfigOverview {
  totalKeywords: number;
  activeKeywords: number;
  keywordsWithPosition: number;
  averagePosition: number | null;
  top3: number;
  top10: number;
  top20: number;
  gains: { keywordId: string; keyword: string; change: number; currentPosition: number | null }[];
  losses: { keywordId: string; keyword: string; change: number; currentPosition: number | null }[];
  notFound: string[];
  distribution: { top3: number; top10: number; top20: number; beyond: number; notFound: number };
  lastCheckedAt: number | null;
  bestPosition: number | null;
  worstPosition: number | null;
  firstRecordedPosition: number | null;
}

export class RankAnalyticsService {
  constructor(
    private readonly configs: RankTrackingConfigRepository,
    private readonly keywords: TrackedKeywordRepository,
    private readonly snapshots: RankSnapshotRepository,
  ) {}

  /**
   * Average position covers only keywords with a detected position in the
   * window (not-found keywords are excluded from the average, counted
   * separately in `notFound`). This convention is used consistently by the
   * UI and exports.
   */
  async overview(
    principal: Principal,
    orgId: string,
    configId: string,
    options: { from?: number | undefined; to?: number | undefined } = {},
  ): Promise<ConfigOverview> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    const keywords = await this.keywords.listByConfig(orgId, config.id);
    const latest = await this.snapshots.latestByConfig(config.id);
    const previous = await this.snapshots.previousByConfig(config.id);

    const gains: ConfigOverview['gains'] = [];
    const losses: ConfigOverview['losses'] = [];
    const notFound: string[] = [];
    const distribution = { top3: 0, top10: 0, top20: 0, beyond: 0, notFound: 0 };
    let positionSum = 0;
    let positionCount = 0;
    let lastCheckedAt: number | null = null;
    let best: number | null = null;
    let worst: number | null = null;
    let firstRecorded: number | null = null;
    let activeKeywords = 0;

    for (const keyword of keywords) {
      if (keyword.status === 'active') activeKeywords += 1;
      const current = latest.get(keyword.id) ?? null;
      const prev = previous.get(keyword.id) ?? null;
      if (
        current?.observedAt != null &&
        (lastCheckedAt === null || current.observedAt > lastCheckedAt)
      ) {
        lastCheckedAt = current.observedAt;
      }
      if (!current || current.status !== 'success') continue;
      if (!current.found || current.position === null) {
        notFound.push(keyword.keyword);
        distribution.notFound += 1;
        continue;
      }
      const pos = current.position;
      positionSum += pos;
      positionCount += 1;
      if (best === null || pos < best) best = pos;
      if (worst === null || pos > worst) worst = pos;
      if (firstRecorded === null || pos < firstRecorded) firstRecorded = pos;
      if (pos <= 3) distribution.top3 += 1;
      if (pos <= 10) distribution.top10 += 1;
      if (pos <= 20) distribution.top20 += 1;
      if (pos > 20) distribution.beyond += 1;

      const change = positionChange(prev?.position ?? null, pos);
      if (change !== null && change > 0) {
        gains.push({
          keywordId: keyword.id,
          keyword: keyword.keyword,
          change,
          currentPosition: pos,
        });
      } else if (change !== null && change < 0) {
        losses.push({
          keywordId: keyword.id,
          keyword: keyword.keyword,
          change,
          currentPosition: pos,
        });
      }
    }

    void options;
    return {
      totalKeywords: keywords.length,
      activeKeywords,
      keywordsWithPosition: positionCount,
      averagePosition: positionCount > 0 ? positionSum / positionCount : null,
      top3: distribution.top3,
      top10: distribution.top10,
      top20: distribution.top20,
      gains: gains.sort((a, b) => b.change - a.change),
      losses: losses.sort((a, b) => a.change - b.change),
      notFound,
      distribution,
      lastCheckedAt,
      bestPosition: best,
      worstPosition: worst,
      firstRecordedPosition: firstRecorded,
    };
  }

  /** Distribution over a date range (historical view). */
  async history(
    principal: Principal,
    orgId: string,
    configId: string,
    options: { from?: number | undefined; to?: number | undefined },
  ) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    const snapshots = await this.snapshots.listByConfig(config.id, {
      from: options.from,
      to: options.to,
    });
    const positionPoints = snapshots
      .filter((s) => s.status === 'success' && s.found && s.position !== null)
      .map((s) => ({
        keywordId: s.trackedKeywordId,
        observedAt: s.observedAt,
        position: s.position!,
      }));
    const positions = positionPoints.map((p) => p.position);
    const changes = positionPoints.filter((p) => p.position !== null).map((p) => p.position);
    void changes;
    return {
      observationCount: snapshots.length,
      positionPoints,
      averagePosition: positions.length
        ? positions.reduce((a, b) => a + b, 0) / positions.length
        : null,
      bestPosition: positions.length ? Math.min(...positions) : null,
      worstPosition: positions.length ? Math.max(...positions) : null,
      notFoundCount: snapshots.filter((s) => s.status === 'success' && !s.found).length,
    };
  }
}

// ---------------------------------------------------------------------------
// Competitors
// ---------------------------------------------------------------------------

export class CompetitorService {
  constructor(
    private readonly configs: RankTrackingConfigRepository,
    private readonly competitors: TrackedCompetitorRepository,
    private readonly snapshots: RankSnapshotRepository,
  ) {}

  async add(
    principal: Principal,
    orgId: string,
    configId: string,
    domain: string,
    displayName: string | null,
  ) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    const normalized = normalizeDomain(domain);
    if (!normalized) throw new ValidationError('Competitor domain is not a valid hostname');
    if (matchesTarget(normalized, config.targetDomain)) {
      throw new ConflictError('The competitor domain cannot be the tracked domain itself');
    }
    const created = await this.competitors.create({
      orgId,
      projectId: config.projectId,
      trackingConfigId: config.id,
      domain: normalized,
      displayName: displayName?.trim() || null,
    });
    if (!created)
      throw new ConflictError('This competitor is already tracked in this configuration');
    return created;
  }

  async list(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    const rows = await this.competitors.listByConfig(orgId, config.id);
    const latest = await this.snapshots.latestByConfig(config.id);
    const snapshotIds = [...latest.values()].map((s) => s.id);
    const serpItems = await this.snapshots.listSerpItems(snapshotIds);

    return rows.map((competitor) => {
      let competitorPosition: number | null = null;
      let targetPosition: number | null = null;
      let sharedKeywords = 0;
      let outranksTarget = 0;
      let targetWins = 0;
      for (const [, snapshot] of latest) {
        if (snapshot.status !== 'success') continue;
        const items = serpItems.get(snapshot.id) ?? [];
        const compBest = bestCompetitorPosition(items, competitor.domain);
        if (compBest === null) continue;
        sharedKeywords += 1;
        competitorPosition =
          competitorPosition === null ? compBest : Math.min(competitorPosition, compBest);
        if (snapshot.found && snapshot.position !== null) {
          targetPosition =
            targetPosition === null
              ? snapshot.position
              : Math.min(targetPosition, snapshot.position);
          if (compBest < snapshot.position) outranksTarget += 1;
          else targetWins += 1;
        } else {
          outranksTarget += 1;
        }
      }
      return {
        competitor,
        competitorPosition,
        targetPosition,
        sharedKeywords,
        outranksTarget,
        targetWins,
      };
    });
  }

  async delete(principal: Principal, orgId: string, competitorId: string) {
    assertCan(principal, orgId, 'project:create');
    const deleted = await this.competitors.delete(orgId, competitorId);
    if (!deleted) throw new NotFoundError('Competitor not found');
    return { ok: true };
  }
}

function matchesTarget(domain: string, targetDomain: string): boolean {
  const a = normalizeDomain(domain);
  const b = normalizeDomain(targetDomain);
  return a !== null && b !== null && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));
}

function bestCompetitorPosition(
  items: { position: number; resultType: string; domain: string | null }[],
  competitorDomain: string,
): number | null {
  let best: number | null = null;
  for (const item of items) {
    if (item.resultType !== 'organic') continue;
    const normalized = normalizeDomain(item.domain ?? '');
    if (!normalized || normalized !== competitorDomain) continue;
    if (best === null || item.position < best) best = item.position;
  }
  return best;
}

// ---------------------------------------------------------------------------
// Alerts service (rule CRUD + event listing)
// ---------------------------------------------------------------------------

export class RankAlertService {
  constructor(
    private readonly configs: RankTrackingConfigRepository,
    private readonly alerts: RankAlertRepository,
  ) {}

  async createRule(
    principal: Principal,
    orgId: string,
    input: {
      trackingConfigId: string;
      trackedKeywordId: string | null;
      alertType: RankAlertRule['alertType'];
      threshold: number | null;
    },
  ) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(orgId, input.trackingConfigId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    if (input.threshold !== null && input.threshold < 1) {
      throw new ValidationError('Threshold must be at least 1');
    }
    return this.alerts.createRule({
      orgId,
      projectId: config.projectId,
      trackingConfigId: config.id,
      trackedKeywordId: input.trackedKeywordId,
      alertType: input.alertType,
      threshold: input.threshold,
    });
  }

  async listRules(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    return this.alerts.listRulesByConfig(orgId, config.id);
  }

  async updateRule(
    principal: Principal,
    orgId: string,
    ruleId: string,
    patch: { enabled?: boolean | undefined; threshold?: number | null | undefined },
  ) {
    assertCan(principal, orgId, 'project:create');
    const rule = await this.alerts.findRule(orgId, ruleId);
    if (!rule) throw new NotFoundError('Alert rule not found');
    return this.alerts.updateRule(orgId, ruleId, patch);
  }

  async listEvents(principal: Principal, orgId: string, configId: string, limit = 100) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    return this.alerts.listEventsByConfig(orgId, config.id, limit);
  }

  async acknowledge(principal: Principal, orgId: string, eventId: string) {
    assertCan(principal, orgId, 'project:create');
    const event = await this.alerts.findEvent(orgId, eventId);
    if (!event) throw new NotFoundError('Alert event not found');
    return this.alerts.acknowledge(orgId, eventId);
  }
}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

export class RankExportService {
  constructor(
    private readonly configs: RankTrackingConfigRepository,
    private readonly keywords: TrackedKeywordRepository,
    private readonly snapshots: RankSnapshotRepository,
    private readonly exports: RankExportRepository,
    private readonly storage: StorageAdapter | null,
  ) {}

  async create(
    principal: Principal,
    orgId: string,
    configId: string,
  ): Promise<{ export: RankExportRecord; csv: string | null }> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    const rows = await this.keywords.listByConfig(orgId, config.id);
    const latest = await this.snapshots.latestByConfig(config.id);

    const header =
      'Keyword,Position,Previous Position,Found,Ranking URL,Location,Language,Device,Last Checked';
    const lines = [header];
    for (const keyword of rows) {
      const snapshot = latest.get(keyword.id) ?? null;
      lines.push(
        [
          escapeCsv(keyword.keyword),
          escapeCsv(
            snapshot?.position === null || snapshot?.position === undefined
              ? ''
              : String(snapshot.position),
          ),
          '',
          escapeCsv(snapshot ? (snapshot.found ? 'yes' : 'no') : 'never'),
          escapeCsv(snapshot?.rankingUrl ?? ''),
          escapeCsv(config.locationName),
          escapeCsv(config.languageCode),
          escapeCsv(config.deviceType),
          escapeCsv(snapshot ? new Date(snapshot.observedAt * 1000).toISOString() : ''),
        ].join(','),
      );
    }
    const csv = `${lines.join('\r\n')}\r\n`;
    const fileName = `rank-tracking-${config.targetDomain}-${new Date().toISOString().slice(0, 10)}.csv`;

    const record = await this.exports.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      userId: principal.userId,
      trackingConfigId: config.id,
      fileName,
    });

    if (rows.length > 1000 && this.storage) {
      const key = `org/${orgId}/project/${config.projectId}/rank-exports/${record.id}.csv`;
      await this.storage.put(key, csv, 'text/csv; charset=utf-8');
      await this.exports.complete(record.id, key, rows.length, csv.length);
      return {
        export: { ...record, status: 'completed', storageKey: key, rowCount: rows.length },
        csv: null,
      };
    }
    await this.exports.complete(record.id, null, rows.length, csv.length);
    return { export: { ...record, status: 'completed', rowCount: rows.length }, csv };
  }

  async get(principal: Principal, orgId: string, exportId: string) {
    assertCan(principal, orgId, 'project:read');
    const record = await this.exports.findByIdInOrg(orgId, exportId);
    if (!record) throw new NotFoundError('Export not found');
    return record;
  }

  async download(
    principal: Principal,
    orgId: string,
    exportId: string,
  ): Promise<{ fileName: string; csv: string }> {
    assertCan(principal, orgId, 'project:read');
    const record = await this.exports.findByIdInOrg(orgId, exportId);
    if (!record) throw new NotFoundError('Export not found');
    if (record.storageKey && this.storage) {
      const obj = await this.storage.get(record.storageKey);
      if (!obj) throw new NotFoundError('Export file is no longer available');
      const csv = typeof obj.body === 'string' ? obj.body : await new Response(obj.body).text();
      return { fileName: record.fileName ?? 'rank-export.csv', csv };
    }
    // Inline regeneration from persisted data (no provider interaction).
    const config = await this.configs.findByIdInOrg(orgId, record.trackingConfigId);
    if (!config) throw new NotFoundError('Tracking configuration not found');
    const rows = await this.keywords.listByConfig(orgId, config.id);
    const latest = await this.snapshots.latestByConfig(config.id);
    const lines = ['Keyword,Position,Found,Ranking URL,Last Checked'];
    for (const keyword of rows) {
      const snapshot = latest.get(keyword.id) ?? null;
      lines.push(
        [
          escapeCsv(keyword.keyword),
          escapeCsv(
            snapshot?.position === null || snapshot?.position === undefined
              ? ''
              : String(snapshot.position),
          ),
          escapeCsv(snapshot ? (snapshot.found ? 'yes' : 'no') : 'never'),
          escapeCsv(snapshot?.rankingUrl ?? ''),
          escapeCsv(snapshot ? new Date(snapshot.observedAt * 1000).toISOString() : ''),
        ].join(','),
      );
    }
    return {
      fileName: record.fileName ?? 'rank-export.csv',
      csv: `${lines.join('\r\n')}\r\n`,
    };
  }
}

function escapeCsv(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  if (/[",\n\r]/.test(v)) v = `"${v.replace(/"/g, '""')}"`;
  return v;
}

export function requireRankAdmin(principal: Principal, orgId: string): void {
  assertCan(principal, orgId, 'org:update');
}

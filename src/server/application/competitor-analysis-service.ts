/**
 * Competitor analysis application services (Phase 4) — configuration,
 * competitor registry, discovery approval, run launching and opportunities.
 *
 * Long analyses run asynchronously: HTTP entrypoints create a run row and
 * enqueue a queue job, then return the run ID; status is polled via the runs
 * endpoint. The job executors live in `competitor-analysis-jobs.ts` and share
 * the Phase 2 provider adapter (no second HTTP client or auth path).
 */

import { ConflictError, NotFoundError, ValidationError } from '@/server/domain/errors';
import { DomainError } from '@/server/domain/errors';
import { assertCan } from '@/server/domain/authorization';
import type { Principal } from '@/server/domain/principal';
import { locationName as geoLocationName } from '@/lib/geo';
import { rootDomain } from '@/server/domain/competitor-analysis';
import { normalizeDomain } from '@/server/domain/rank-detection';
import type {
  AnalysisRunRepository,
  CompetitorConfigRepository,
  CompetitorDomainRepository,
  CompetitorExportRepository,
  DiscoveryResultRepository,
  DiscoveryRunRepository,
  DomainSnapshotRepository,
  GapRepository,
  OpportunityRepository,
} from '@/server/infrastructure/db/competitor-analysis-repository';
import {
  type MonitoringStatus,
  type RelevanceStatus,
} from '@/server/infrastructure/db/competitor-analysis-repository';
import type { JobService } from './job-service';
import type { ProjectService } from './project-service';
import type { ProviderError } from '@/server/providers/types';
import type {
  CompetitorAnalysisConfig,
  CompetitorAnalysisRun,
  CompetitorDiscoveryResult,
  CompetitorDomain,
  CompetitorDomainSnapshot,
  CompetitorKeywordGap,
  CompetitorExport,
  CompetitorOpportunity,
} from '@/db/schema';

export const COMPETITOR_JOB_TYPES = {
  discovery: 'competitor.discovery',
  domainOverview: 'competitor.domain_overview',
  keywordCollection: 'competitor.keyword_collection',
  keywordGap: 'competitor.keyword_gap',
  historical: 'competitor.historical',
  export: 'competitor.export',
} as const;

/** Default analysis settings, overridable per configuration. */
export const DEFAULT_COMPETITOR_SETTINGS = {
  discoveryLimit: 20,
  keywordCollectionLimit: 300,
  minSearchVolume: 0,
  minRankingPosition: 20,
  matchMode: 'root' as 'root' | 'subdomain',
  cacheTtlSeconds: 86_400,
};

export interface CompetitorSettings {
  discoveryLimit: number;
  keywordCollectionLimit: number;
  minSearchVolume: number;
  minRankingPosition: number;
  matchMode: 'root' | 'subdomain';
  cacheTtlSeconds: number;
}

export function parseCompetitorSettings(raw: unknown): CompetitorSettings {
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  const int = (key: string, def: number, min: number, max: number): number => {
    const value = source[key];
    if (value === undefined || value === null) return def;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) {
      throw new ValidationError(`Setting "${key}" must be an integer`);
    }
    if (parsed < min || parsed > max) {
      throw new ValidationError(`Setting "${key}" must be between ${min} and ${max}`);
    }
    return parsed;
  };
  const matchMode = source.matchMode;
  if (matchMode !== undefined && matchMode !== 'root' && matchMode !== 'subdomain') {
    throw new ValidationError('Setting "matchMode" must be "root" or "subdomain"');
  }
  return {
    discoveryLimit: int('discoveryLimit', DEFAULT_COMPETITOR_SETTINGS.discoveryLimit, 1, 100),
    keywordCollectionLimit: int(
      'keywordCollectionLimit',
      DEFAULT_COMPETITOR_SETTINGS.keywordCollectionLimit,
      1,
      1000,
    ),
    minSearchVolume: int(
      'minSearchVolume',
      DEFAULT_COMPETITOR_SETTINGS.minSearchVolume,
      0,
      10_000_000,
    ),
    minRankingPosition: int(
      'minRankingPosition',
      DEFAULT_COMPETITOR_SETTINGS.minRankingPosition,
      1,
      100,
    ),
    matchMode: matchMode === 'subdomain' ? 'subdomain' : 'root',
    cacheTtlSeconds: int(
      'cacheTtlSeconds',
      DEFAULT_COMPETITOR_SETTINGS.cacheTtlSeconds,
      0,
      604_800,
    ),
  };
}

/** Safe user-facing message for provider failures (mirrors Phase 2/3 wording). */
export function competitorProviderMessage(error: ProviderError): string {
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'DataForSEO authentication failed. Check the provider credentials configured by the administrator.';
    case 'INSUFFICIENT_BALANCE':
      return 'The provider account has insufficient balance. Contact the administrator.';
    case 'RATE_LIMITED':
      return 'The provider is rate limiting requests. Try again shortly.';
    case 'PROVIDER_TIMEOUT':
    case 'PROVIDER_UNAVAILABLE':
      return 'The provider is temporarily unavailable. The analysis will be retried.';
    default:
      return 'The competitor analysis failed because of a provider error.';
  }
}

export function takeCompetitorUsage(
  provider: {
    takeLastUsage?: () => {
      endpoint: string;
      cost: number | null;
      currency: string;
      durationMs: number;
    } | null;
  } | null,
): { endpoint: string; cost: number | null; currency: string; durationMs: number } | null {
  return provider?.takeLastUsage?.() ?? null;
}

export class CompetitorProviderRequiredError extends DomainError {
  constructor() {
    super(
      'The SEO data provider is not configured. Ask the administrator to set the DataForSEO credentials.',
    );
    this.name = 'CompetitorProviderRequiredError';
  }
}

/** UTC date (YYYY-MM-DD) used in daily idempotency keys. */
function utcDate(now: number): string {
  return new Date(now * 1000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Configuration management
// ---------------------------------------------------------------------------

export interface CreateCompetitorConfigInput {
  projectId: string;
  name: string;
  targetDomain: string;
  locationCode: number;
  languageCode: string;
  settings?: unknown;
}

export class CompetitorConfigService {
  constructor(
    private readonly configs: CompetitorConfigRepository,
    private readonly projects: ProjectService,
  ) {}

  async create(
    principal: Principal,
    orgId: string,
    input: CreateCompetitorConfigInput,
  ): Promise<CompetitorAnalysisConfig> {
    assertCan(principal, orgId, 'project:create');
    const project = await this.projects.get(principal, orgId, input.projectId);
    const targetDomain = normalizeDomain(input.targetDomain);
    if (!targetDomain || !targetDomain.includes('.')) {
      throw new ValidationError('A valid target domain (e.g. example.com) is required');
    }
    const settings = parseCompetitorSettings(input.settings ?? {});
    return this.configs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: project.id,
      userId: principal.userId,
      name: input.name.trim(),
      targetDomain,
      locationCode: input.locationCode,
      locationName: geoLocationName(input.locationCode),
      languageCode: input.languageCode,
      settings: settings as unknown as Record<string, unknown>,
    });
  }

  async list(principal: Principal, orgId: string, projectId?: string) {
    assertCan(principal, orgId, 'project:read');
    return this.configs.listByOrg(orgId, projectId);
  }

  async get(
    principal: Principal,
    orgId: string,
    configId: string,
  ): Promise<CompetitorAnalysisConfig> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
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
      settings?: unknown;
    },
  ): Promise<CompetitorAnalysisConfig> {
    assertCan(principal, orgId, 'project:create');
    const existing = await this.configs.findByIdInOrg(orgId, configId);
    if (!existing) throw new NotFoundError('Competitor analysis configuration not found');
    const update: Parameters<CompetitorConfigRepository['update']>[2] = {};
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new ValidationError('Name cannot be empty');
      update.name = name;
    }
    if (patch.targetDomain !== undefined) {
      const domain = normalizeDomain(patch.targetDomain);
      if (!domain || !domain.includes('.')) {
        throw new ValidationError('A valid target domain (e.g. example.com) is required');
      }
      update.targetDomain = domain;
    }
    if (patch.locationCode !== undefined) {
      update.locationCode = patch.locationCode;
      update.locationName = geoLocationName(patch.locationCode);
    }
    if (patch.languageCode !== undefined) update.languageCode = patch.languageCode;
    if (patch.settings !== undefined) {
      update.settings = parseCompetitorSettings(patch.settings) as unknown as Record<
        string,
        unknown
      >;
    }
    const updated = await this.configs.update(orgId, configId, update);
    if (!updated) throw new NotFoundError('Competitor analysis configuration not found');
    return updated;
  }

  async setStatus(
    principal: Principal,
    orgId: string,
    configId: string,
    status: 'active' | 'paused',
  ): Promise<CompetitorAnalysisConfig> {
    assertCan(principal, orgId, 'project:create');
    const updated = await this.configs.update(orgId, configId, { status });
    if (!updated) throw new NotFoundError('Competitor analysis configuration not found');
    return updated;
  }

  async delete(principal: Principal, orgId: string, configId: string): Promise<void> {
    assertCan(principal, orgId, 'project:create');
    const deleted = await this.configs.delete(orgId, configId);
    if (!deleted) throw new NotFoundError('Competitor analysis configuration not found');
  }
}

// ---------------------------------------------------------------------------
// Competitor registry (manual add + discovery approval)
// ---------------------------------------------------------------------------

const COMPETITOR_TYPES = [
  'direct',
  'organic',
  'marketplace',
  'directory',
  'publisher',
  'other',
] as const;
type CompetitorType = (typeof COMPETITOR_TYPES)[number];

export class CompetitorDomainService {
  constructor(
    private readonly configs: CompetitorConfigRepository,
    private readonly domains: CompetitorDomainRepository,
    private readonly discoveryResults: DiscoveryResultRepository,
    private readonly projects: ProjectService,
  ) {}

  /** Manual addition by a user: immediately relevant and monitored. */
  async addManual(
    principal: Principal,
    orgId: string,
    configId: string,
    input: {
      domain: string;
      displayName?: string | undefined;
      competitorType?: string | undefined;
    },
  ): Promise<CompetitorDomain> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const domain = normalizeDomain(input.domain);
    if (!domain || !domain.includes('.')) {
      throw new ValidationError('A valid competitor domain (e.g. example.com) is required');
    }
    if (domain === config.targetDomain) {
      throw new ValidationError('The target domain cannot be added as its own competitor');
    }
    let competitorType: CompetitorType = 'direct';
    if (input.competitorType !== undefined) {
      if (!COMPETITOR_TYPES.includes(input.competitorType as CompetitorType)) {
        throw new ValidationError(`competitorType must be one of: ${COMPETITOR_TYPES.join(', ')}`);
      }
      competitorType = input.competitorType as CompetitorType;
    }
    const created = await this.domains.upsert({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      analysisConfigId: config.id,
      domain,
      originalDomain: input.domain.trim() || null,
      displayName: input.displayName?.trim() || null,
      competitorType,
      discoverySource: 'manual',
      relevanceStatus: 'relevant',
      monitoringStatus: 'monitored',
    });
    if (!created)
      throw new ConflictError('This domain is already a competitor in this configuration');
    return created;
  }

  /**
   * Discovery review: the user confirms (or rejects) one discovered candidate.
   * Only `relevant` candidates become monitored competitors.
   */
  async reviewDiscovery(
    principal: Principal,
    orgId: string,
    configId: string,
    resultId: string,
    relevance: Extract<RelevanceStatus, 'relevant' | 'irrelevant' | 'ignored'>,
  ): Promise<{ result: CompetitorDiscoveryResult; competitor: CompetitorDomain | null }> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const result = await this.discoveryResults.findByIdInOrg(orgId, resultId);
    if (!result || result.analysisConfigId !== config.id) {
      throw new NotFoundError('Discovery result not found');
    }
    const updated = await this.discoveryResults.updateRelevance(orgId, resultId, relevance);
    if (!updated) throw new NotFoundError('Discovery result not found');

    if (relevance !== 'relevant') {
      return { result: updated, competitor: null };
    }
    const domain = rootDomain(result.domain) ?? result.domain;
    const competitor = await this.domains.upsert({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      analysisConfigId: config.id,
      domain,
      originalDomain: result.domain,
      displayName: null,
      competitorType: 'organic',
      discoverySource: 'discovery',
      relevanceStatus: 'relevant',
      monitoringStatus: 'monitored',
    });
    if (!competitor) {
      const existing = await this.domains.findByConfigAndDomain(config.id, domain);
      return { result: updated, competitor: existing };
    }
    return { result: updated, competitor };
  }

  async update(
    principal: Principal,
    orgId: string,
    competitorId: string,
    patch: {
      displayName?: string | null | undefined;
      competitorType?: string | undefined;
      relevanceStatus?: RelevanceStatus | undefined;
      monitoringStatus?: MonitoringStatus | undefined;
    },
  ): Promise<CompetitorDomain> {
    assertCan(principal, orgId, 'project:create');
    const existing = await this.domains.findByIdInOrg(orgId, competitorId);
    if (!existing) throw new NotFoundError('Competitor not found');
    const update: Parameters<CompetitorDomainRepository['update']>[2] = {};
    if (patch.displayName !== undefined) update.displayName = patch.displayName?.trim() || null;
    if (patch.competitorType !== undefined) {
      if (!COMPETITOR_TYPES.includes(patch.competitorType as CompetitorType)) {
        throw new ValidationError(`competitorType must be one of: ${COMPETITOR_TYPES.join(', ')}`);
      }
      update.competitorType = patch.competitorType as CompetitorType;
    }
    if (patch.relevanceStatus !== undefined) update.relevanceStatus = patch.relevanceStatus;
    if (patch.monitoringStatus !== undefined) update.monitoringStatus = patch.monitoringStatus;
    const updated = await this.domains.update(orgId, competitorId, update);
    if (!updated) throw new NotFoundError('Competitor not found');
    return updated;
  }

  async remove(principal: Principal, orgId: string, competitorId: string): Promise<void> {
    assertCan(principal, orgId, 'project:create');
    const deleted = await this.domains.delete(orgId, competitorId);
    if (!deleted) throw new NotFoundError('Competitor not found');
  }

  async list(
    principal: Principal,
    orgId: string,
    configId: string,
    filters: { relevanceStatus?: RelevanceStatus; monitoringStatus?: MonitoringStatus } = {},
  ) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    return this.domains.listByConfig(config.id, filters);
  }
}

// ---------------------------------------------------------------------------
// Run launching (HTTP → run row + queue job)
// ---------------------------------------------------------------------------

export interface LaunchedRun {
  run: CompetitorAnalysisRun;
  deduplicated: boolean;
}

export class CompetitorRunLauncher {
  constructor(
    private readonly configs: CompetitorConfigRepository,
    private readonly domains: CompetitorDomainRepository,
    private readonly runs: AnalysisRunRepository,
    private readonly discoveryRuns: DiscoveryRunRepository,
    private readonly exports: CompetitorExportRepository,
    private readonly jobService: JobService,
    private readonly projects: ProjectService,
  ) {}

  async startDiscovery(
    principal: Principal,
    orgId: string,
    configId: string,
  ): Promise<LaunchedRun> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.requireConfig(orgId, configId);
    const run = await this.runs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      userId: principal.userId,
      analysisConfigId: config.id,
      runType: 'discovery',
      targetDomain: config.targetDomain,
      parameters: { discoveryLimit: parseCompetitorSettings(config.settings).discoveryLimit },
    });
    const discoveryRun = await this.discoveryRuns.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      analysisConfigId: config.id,
      targetDomain: config.targetDomain,
      locationCode: config.locationCode,
      languageCode: config.languageCode,
    });
    const { job, deduplicated } = await this.jobService.createJob({
      type: COMPETITOR_JOB_TYPES.discovery,
      orgId,
      projectId: config.projectId,
      payload: { configId: config.id, analysisRunId: run.id, discoveryRunId: discoveryRun.id },
      idempotencyKey: `competitor-discovery:${config.id}:${utcDate(nowSeconds())}`,
      maxAttempts: 3,
    });
    if (!deduplicated && job.status === 'pending') await this.jobService.dispatch(job);
    return { run, deduplicated };
  }

  async startDomainOverview(
    principal: Principal,
    orgId: string,
    configId: string,
    input: { competitorIds?: string[] | undefined; forceRefresh?: boolean | undefined } = {},
  ): Promise<LaunchedRun> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.requireConfig(orgId, configId);
    const run = await this.runs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      userId: principal.userId,
      analysisConfigId: config.id,
      runType: 'domain_overview',
      targetDomain: config.targetDomain,
      parameters: {
        competitorIds: input.competitorIds ?? null,
        forceRefresh: input.forceRefresh ?? false,
      },
    });
    const { job, deduplicated } = await this.jobService.createJob({
      type: COMPETITOR_JOB_TYPES.domainOverview,
      orgId,
      projectId: config.projectId,
      payload: {
        configId: config.id,
        analysisRunId: run.id,
        competitorIds: input.competitorIds ?? null,
        forceRefresh: input.forceRefresh ?? false,
      },
      idempotencyKey: `competitor-overview:${run.id}`,
      maxAttempts: 3,
    });
    if (!deduplicated && job.status === 'pending') await this.jobService.dispatch(job);
    return { run, deduplicated };
  }

  async startKeywordCollection(
    principal: Principal,
    orgId: string,
    configId: string,
    input: { domain?: string | undefined } = {},
  ): Promise<LaunchedRun> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.requireConfig(orgId, configId);
    let domain = config.targetDomain;
    if (input.domain !== undefined) {
      const normalized = normalizeDomain(input.domain);
      if (!normalized || !normalized.includes('.')) {
        throw new ValidationError('A valid domain is required');
      }
      domain = normalized;
      const known = await this.domains.findByConfigAndDomain(config.id, domain);
      if (!known)
        throw new NotFoundError('Domain is not a tracked competitor of this configuration');
    }
    const run = await this.runs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      userId: principal.userId,
      analysisConfigId: config.id,
      runType: 'ranked_keywords',
      targetDomain: config.targetDomain,
      parameters: { domain },
    });
    const { job, deduplicated } = await this.jobService.createJob({
      type: COMPETITOR_JOB_TYPES.keywordCollection,
      orgId,
      projectId: config.projectId,
      payload: { configId: config.id, analysisRunId: run.id, domain },
      idempotencyKey: `competitor-keywords:${run.id}`,
      maxAttempts: 3,
    });
    if (!deduplicated && job.status === 'pending') await this.jobService.dispatch(job);
    return { run, deduplicated };
  }

  async startKeywordGap(
    principal: Principal,
    orgId: string,
    configId: string,
    input: { competitorIds?: string[] | undefined; collectMissing?: boolean | undefined } = {},
  ): Promise<LaunchedRun> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.requireConfig(orgId, configId);
    const run = await this.runs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      userId: principal.userId,
      analysisConfigId: config.id,
      runType: 'keyword_gap',
      targetDomain: config.targetDomain,
      parameters: {
        competitorIds: input.competitorIds ?? null,
        collectMissing: input.collectMissing ?? true,
      },
    });
    const { job, deduplicated } = await this.jobService.createJob({
      type: COMPETITOR_JOB_TYPES.keywordGap,
      orgId,
      projectId: config.projectId,
      payload: {
        configId: config.id,
        analysisRunId: run.id,
        competitorIds: input.competitorIds ?? null,
        collectMissing: input.collectMissing ?? true,
      },
      idempotencyKey: `competitor-gap:${run.id}`,
      maxAttempts: 3,
    });
    if (!deduplicated && job.status === 'pending') await this.jobService.dispatch(job);
    return { run, deduplicated };
  }

  async startHistorical(
    principal: Principal,
    orgId: string,
    configId: string,
    input: { competitorIds?: string[] | undefined } = {},
  ): Promise<LaunchedRun> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.requireConfig(orgId, configId);
    const run = await this.runs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      userId: principal.userId,
      analysisConfigId: config.id,
      runType: 'historical',
      targetDomain: config.targetDomain,
      parameters: { competitorIds: input.competitorIds ?? null },
    });
    const { job, deduplicated } = await this.jobService.createJob({
      type: COMPETITOR_JOB_TYPES.historical,
      orgId,
      projectId: config.projectId,
      payload: {
        configId: config.id,
        analysisRunId: run.id,
        competitorIds: input.competitorIds ?? null,
      },
      idempotencyKey: `competitor-historical:${run.id}`,
      maxAttempts: 3,
    });
    if (!deduplicated && job.status === 'pending') await this.jobService.dispatch(job);
    return { run, deduplicated };
  }

  async requireConfig(orgId: string, configId: string): Promise<CompetitorAnalysisConfig> {
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    return config;
  }

  async startExport(
    principal: Principal,
    orgId: string,
    configId: string,
    input: { exportType: string; analysisRunId?: string | undefined },
  ): Promise<{ export: CompetitorExport; run: CompetitorAnalysisRun; deduplicated: boolean }> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.requireConfig(orgId, configId);
    if (!EXPORT_TYPES.includes(input.exportType as CompetitorConfigExportType)) {
      throw new ValidationError(`exportType must be one of: ${EXPORT_TYPES.join(', ')}`);
    }
    const exportRecord = await this.exports.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      userId: principal.userId,
      analysisConfigId: config.id,
      analysisRunId: input.analysisRunId ?? null,
      exportType: input.exportType as CompetitorExport['exportType'],
    });
    const run = await this.runs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      userId: principal.userId,
      analysisConfigId: config.id,
      runType: 'export',
      targetDomain: config.targetDomain,
      parameters: { exportId: exportRecord.id, exportType: exportRecord.exportType },
    });
    const { job, deduplicated } = await this.jobService.createJob({
      type: COMPETITOR_JOB_TYPES.export,
      orgId,
      projectId: config.projectId,
      payload: {
        configId: config.id,
        analysisRunId: run.id,
        exportId: exportRecord.id,
        exportType: exportRecord.exportType,
      },
      idempotencyKey: `competitor-export:${exportRecord.id}`,
      maxAttempts: 3,
    });
    if (!deduplicated && job.status === 'pending') await this.jobService.dispatch(job);
    return { export: exportRecord, run, deduplicated };
  }
}

const EXPORT_TYPES = [
  'discovered_competitors',
  'domain_comparison',
  'keyword_gaps',
  'shared_keywords',
  'competitor_keywords',
  'opportunities',
  'historical_metrics',
] as const;
type CompetitorConfigExportType = (typeof EXPORT_TYPES)[number];

// ---------------------------------------------------------------------------
// Run status / results (polled by the UI)
// ---------------------------------------------------------------------------

export class CompetitorRunService {
  constructor(
    private readonly configs: CompetitorConfigRepository,
    private readonly runs: AnalysisRunRepository,
    private readonly discoveryRuns: DiscoveryRunRepository,
    private readonly discoveryResults: DiscoveryResultRepository,
    private readonly domainSnapshots: DomainSnapshotRepository,
    private readonly gaps: GapRepository,
  ) {}

  async get(principal: Principal, orgId: string, runId: string): Promise<CompetitorAnalysisRun> {
    assertCan(principal, orgId, 'project:read');
    const run = await this.runs.findByIdInOrg(orgId, runId);
    if (!run) throw new NotFoundError('Analysis run not found');
    return run;
  }

  async listByConfig(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    return this.runs.listByConfig(config.id);
  }

  async listDiscoveries(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    return this.discoveryRuns.listByConfig(config.id);
  }

  async listDiscoveryResults(
    principal: Principal,
    orgId: string,
    discoveryRunId: string,
  ): Promise<CompetitorDiscoveryResult[]> {
    assertCan(principal, orgId, 'project:read');
    const discoveryRun = await this.discoveryRuns.findByIdInOrg(orgId, discoveryRunId);
    if (!discoveryRun) throw new NotFoundError('Discovery run not found');
    return this.discoveryResults.listByRun(discoveryRun.id);
  }

  /** Gap rows of the latest completed keyword-gap run. */
  async latestGaps(
    principal: Principal,
    orgId: string,
    configId: string,
  ): Promise<CompetitorKeywordGap[]> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const runs = await this.runs.listByConfig(config.id, 50);
    const gapRun = runs.find((run) => run.runType === 'keyword_gap' && run.status === 'completed');
    if (!gapRun) return [];
    return this.gaps.listByRun(gapRun.id);
  }

  /** Latest domain-level snapshot per domain (target + competitors). */
  async overview(
    principal: Principal,
    orgId: string,
    configId: string,
  ): Promise<CompetitorDomainSnapshot[]> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const latest = await this.domainSnapshots.latestByDomain(config.id);
    return [...latest.values()].sort((a, b) => a.domain.localeCompare(b.domain));
  }
}

// ---------------------------------------------------------------------------
// Opportunities pipeline
// ---------------------------------------------------------------------------

const OPPORTUNITY_STATUSES = ['new', 'reviewed', 'saved', 'dismissed'] as const;
type OpportunityStatus = (typeof OPPORTUNITY_STATUSES)[number];

export class CompetitorOpportunityService {
  constructor(
    private readonly configs: CompetitorConfigRepository,
    private readonly opportunities: OpportunityRepository,
  ) {}

  async list(
    principal: Principal,
    orgId: string,
    configId: string,
    filters: { status?: string | undefined; opportunityType?: string | undefined } = {},
  ): Promise<CompetitorOpportunity[]> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(orgId, configId);
    if (!config) throw new NotFoundError('Competitor analysis configuration not found');
    const parsed: {
      status?: CompetitorOpportunity['status'];
      opportunityType?: CompetitorOpportunity['opportunityType'];
    } = {};
    if (filters.status !== undefined) {
      if (!OPPORTUNITY_STATUSES.includes(filters.status as OpportunityStatus)) {
        throw new ValidationError(`status must be one of: ${OPPORTUNITY_STATUSES.join(', ')}`);
      }
      parsed.status = filters.status as CompetitorOpportunity['status'];
    }
    if (filters.opportunityType !== undefined) {
      parsed.opportunityType = filters.opportunityType as CompetitorOpportunity['opportunityType'];
    }
    return this.opportunities.listByConfig(config.id, parsed);
  }

  async update(
    principal: Principal,
    orgId: string,
    opportunityId: string,
    patch: {
      status?: string | undefined;
      priority?: number | undefined;
      notes?: string | undefined;
    },
  ): Promise<CompetitorOpportunity> {
    assertCan(principal, orgId, 'project:create');
    const existing = await this.opportunities.findByIdInOrg(orgId, opportunityId);
    if (!existing) throw new NotFoundError('Opportunity not found');
    const update: Parameters<OpportunityRepository['update']>[2] = {};
    if (patch.status !== undefined) {
      if (!OPPORTUNITY_STATUSES.includes(patch.status as OpportunityStatus)) {
        throw new ValidationError(`status must be one of: ${OPPORTUNITY_STATUSES.join(', ')}`);
      }
      update.status = patch.status as CompetitorOpportunity['status'];
    }
    if (patch.priority !== undefined) {
      if (!Number.isInteger(patch.priority) || patch.priority < 0 || patch.priority > 100) {
        throw new ValidationError('priority must be an integer between 0 and 100');
      }
      update.priority = patch.priority;
    }
    if (patch.notes !== undefined) update.notes = patch.notes.trim() || null;
    const updated = await this.opportunities.update(orgId, opportunityId, update);
    if (!updated) throw new NotFoundError('Opportunity not found');
    return updated;
  }
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

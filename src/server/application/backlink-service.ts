/**
 * Backlink analysis application services (Phase 6).
 *
 * The same services serve the HTTP handlers, the queue executors, and the
 * cron dispatcher. All persistence is org/project-scoped; provider calls go
 * through the Phase 2 `DataForSEOProvider` via the `BacklinksProvider`
 * interface (no second HTTP client, no second authentication path). Costs
 * recorded are provider-reported only.
 */

import { ConflictError, DomainError, NotFoundError, ValidationError } from '@/server/domain/errors';
import { assertCan } from '@/server/domain/authorization';
import type { Principal } from '@/server/domain/principal';
import {
  backlinkDedupKey,
  categorizeAnchor,
  classifyGap,
  normalizeAnchor,
  OPPORTUNITY_SCORE_VERSION,
  parseBacklinkTarget,
  scoreOpportunity,
} from '@/server/domain/backlinks';
import type {
  BacklinkAlertRepository,
  BacklinkCompetitorRepository,
  BacklinkConfigRepository,
  BacklinkExportRepository,
  BacklinkGapRepository,
  BacklinkOpportunityRepository,
  BacklinkRecordRepository,
  BacklinkRunRepository,
  BacklinkScheduleRepository,
  BacklinkSummaryRepository,
} from '@/server/infrastructure/db/backlink-repository';
import { type NewBacklinkRecord } from '@/server/infrastructure/db/backlink-repository';
import type { ProviderUsageRepository } from '@/server/infrastructure/db/keyword-research-repository';
import type { StorageAdapter, StoredObject } from '@/server/infrastructure/storage';
import { buildStorageKey } from '@/server/infrastructure/storage';
import type {
  BacklinksProvider,
  BacklinkStatusType,
  NormalizedBacklinkSummary,
  ProviderErrorCode,
  ProviderError,
} from '@/server/providers/types';
import type {
  AnchorTextSnapshot,
  BacklinkAlertRule,
  BacklinkConfig,
  BacklinkExport,
  BacklinkOpportunity,
  BacklinkProviderHistory,
  ReferringDomain,
} from '@/db/schema';
import { nowSeconds } from '@/db/clock';
import type { JobService } from './job-service';
import type { ProjectService } from './project-service';

export const BACKLINK_JOB_TYPES = {
  summary: 'backlink_summary',
  collection: 'backlink_collection',
  referringDomains: 'referring_domain_collection',
  anchors: 'anchor_collection',
  competitorDiscovery: 'backlink_competitor_discovery',
  gapAnalysis: 'backlink_gap_analysis',
  historical: 'backlink_historical_analysis',
} as const;

export type BacklinkJobType = (typeof BACKLINK_JOB_TYPES)[keyof typeof BACKLINK_JOB_TYPES];

const FREQUENCY_SECONDS: Record<'daily' | 'weekly', number> = {
  daily: 86_400,
  weekly: 604_800,
};

const MAX_LIMIT = 1000;

export class ProviderRequiredError extends DomainError {
  constructor() {
    super(
      'The backlink provider is not configured. Ask the administrator to set the DataForSEO credentials.',
    );
    this.name = 'ProviderRequiredError';
  }
}

/** Safe user-facing message for provider failures (mirrors Phase 2/3 wording). */
export function backlinkProviderMessage(error: ProviderError): string {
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
      return 'The backlink analysis failed because of a provider error.';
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

function takeUsage(provider: BacklinksProvider): {
  endpoint: string;
  cost: number | null;
  currency: string;
  durationMs: number;
} | null {
  return (provider as ProviderUsageSource).takeLastUsage?.() ?? null;
}

export interface BacklinkAnalysisDeps {
  provider: BacklinksProvider | null;
  configs: BacklinkConfigRepository;
  runs: BacklinkRunRepository;
  summaries: BacklinkSummaryRepository;
  records: BacklinkRecordRepository;
  referring: ReferringDomainRepositoryLike;
  anchors: AnchorRepositoryLike;
  competitors: BacklinkCompetitorRepository;
  gaps: BacklinkGapRepository;
  opportunities: BacklinkOpportunityRepository;
  schedules: BacklinkScheduleRepository;
  alerts: BacklinkAlertRepository;
  history: ProviderHistoryRepositoryLike;
  usage: ProviderUsageRepository;
  projects: ProjectService;
}

interface ReferringDomainRepositoryLike {
  insertMany(
    rows: {
      orgId: string;
      projectId: string;
      configId: string;
      runId: string;
      domain: string;
      normalizedDomain: string;
      domainRank: number | null;
      backlinksCount: number | null;
      referringPagesCount: number | null;
      dofollowCount: number | null;
      nofollowCount: number | null;
      spamScore: number | null;
      country: string | null;
      tld: string | null;
      platformType: string | null;
      firstSeen: string | null;
      lastSeen: string | null;
      observedAt: number;
    }[],
  ): Promise<{ inserted: number }>;
  listByConfig(
    configId: string,
    options?: {
      search?: string | undefined;
      minRank?: number | undefined;
      limit?: number | undefined;
      offset?: number | undefined;
      orderBy?: 'rank' | 'backlinks' | 'observed' | undefined;
    },
  ): Promise<{ items: ReferringDomain[]; total: number }>;
}

interface AnchorRepositoryLike {
  insertMany(
    rows: {
      orgId: string;
      projectId: string;
      configId: string;
      runId: string;
      anchorText: string;
      normalizedAnchor: string;
      anchorCategory: string | null;
      backlinksCount: number | null;
      referringDomainsCount: number | null;
      dofollowCount: number | null;
      nofollowCount: number | null;
      observedAt: number;
    }[],
  ): Promise<{ inserted: number }>;
  listByConfig(configId: string, limit?: number): Promise<AnchorTextSnapshot[]>;
}

// ---------------------------------------------------------------------------
// Configuration management
// ---------------------------------------------------------------------------

export interface CreateBacklinkConfigInput {
  orgId: string;
  projectId: string;
  name: string;
  target: string;
  targetType: 'domain' | 'subdomain' | 'page';
  domainMatchingMode: 'exact' | 'subdomain';
  includeSubdomains: boolean;
  includeIndirectLinks: boolean;
  backlinkStatusType: BacklinkStatusType;
  frequency: 'daily' | 'weekly' | 'manual';
  maxBacklinks: number;
  maxReferringDomains: number;
  maxAnchors: number;
}

export class BacklinkConfigService {
  constructor(
    private readonly configs: BacklinkConfigRepository,
    private readonly schedules: BacklinkScheduleRepository,
    private readonly projects: ProjectService,
  ) {}

  async create(principal: Principal, input: CreateBacklinkConfigInput) {
    assertCan(principal, input.orgId, 'project:create');
    const project = await this.projects.get(principal, input.orgId, input.projectId);
    const parsed = parseBacklinkTarget(input.target, input.targetType);
    if (!parsed) {
      throw new ValidationError(
        input.targetType === 'page'
          ? 'Page target must be an absolute http(s) URL'
          : 'Target is not a valid hostname',
      );
    }
    for (const [field, value] of [
      ['maxBacklinks', input.maxBacklinks],
      ['maxReferringDomains', input.maxReferringDomains],
      ['maxAnchors', input.maxAnchors],
    ] as const) {
      if (value < 1 || value > MAX_LIMIT) {
        throw new ValidationError(`${field} must be between 1 and ${MAX_LIMIT}`);
      }
    }
    const now = Math.floor(Date.now() / 1000);
    const nextRunAt: number | null =
      input.frequency === 'manual' ? null : now + FREQUENCY_SECONDS[input.frequency];
    const config = await this.configs.create({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      projectId: project.id,
      userId: principal.userId,
      name: input.name.trim(),
      targetDomain: parsed.target,
      normalizedDomain: parsed.normalizedDomain,
      targetType: input.targetType,
      domainMatchingMode: input.domainMatchingMode,
      includeSubdomains: input.includeSubdomains,
      includeIndirectLinks: input.includeIndirectLinks,
      backlinkStatusType: input.backlinkStatusType,
      frequency: input.frequency,
      maxBacklinks: input.maxBacklinks,
      maxReferringDomains: input.maxReferringDomains,
      maxAnchors: input.maxAnchors,
      nextRunAt,
    });
    if (input.frequency !== 'manual' && nextRunAt !== null) {
      await this.schedules.upsert({
        id: crypto.randomUUID(),
        orgId: input.orgId,
        projectId: project.id,
        configId: config.id,
        frequency: input.frequency,
        nextRunAt,
      });
    }
    return config;
  }

  async list(principal: Principal, orgId: string, projectId: string) {
    assertCan(principal, orgId, 'project:read');
    await this.projects.get(principal, orgId, projectId);
    return this.configs.listByProject(orgId, projectId);
  }

  async get(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    return config;
  }

  async update(
    principal: Principal,
    orgId: string,
    configId: string,
    patch: {
      name?: string | undefined;
      frequency?: 'daily' | 'weekly' | 'manual' | undefined;
      maxBacklinks?: number | undefined;
      maxReferringDomains?: number | undefined;
      maxAnchors?: number | undefined;
      includeSubdomains?: boolean | undefined;
      includeIndirectLinks?: boolean | undefined;
      backlinkStatusType?: BacklinkStatusType | undefined;
    },
  ) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.get(principal, orgId, configId);
    const update: Record<string, unknown> = {};
    if (patch.name !== undefined) update.name = patch.name.trim();
    if (patch.frequency !== undefined) update.frequency = patch.frequency;
    if (patch.includeSubdomains !== undefined) {
      update.includeSubdomains = patch.includeSubdomains;
    }
    if (patch.includeIndirectLinks !== undefined) {
      update.includeIndirectLinks = patch.includeIndirectLinks;
    }
    if (patch.backlinkStatusType !== undefined) {
      update.backlinkStatusType = patch.backlinkStatusType;
    }
    for (const [field, value] of [
      ['maxBacklinks', patch.maxBacklinks],
      ['maxReferringDomains', patch.maxReferringDomains],
      ['maxAnchors', patch.maxAnchors],
    ] as const) {
      if (value !== undefined) {
        if (value < 1 || value > MAX_LIMIT) {
          throw new ValidationError(`${field} must be between 1 and ${MAX_LIMIT}`);
        }
        update[field] = value;
      }
    }
    await this.configs.update(config.id, orgId, update);
    if (patch.frequency !== undefined) {
      const schedule = await this.schedules.findByConfigId(config.id);
      if (patch.frequency === 'manual') {
        if (schedule) await this.schedules.setStatus(config.id, 'paused');
      } else {
        const base =
          schedule?.nextRunAt ?? Math.floor(Date.now() / 1000) + FREQUENCY_SECONDS[patch.frequency];
        await this.schedules.upsert({
          id: schedule?.id ?? crypto.randomUUID(),
          orgId,
          projectId: config.projectId,
          configId: config.id,
          frequency: patch.frequency,
          nextRunAt: base,
        });
      }
    }
    return this.configs.findByIdInOrg(config.id, orgId);
  }

  async setStatus(
    principal: Principal,
    orgId: string,
    configId: string,
    status: 'active' | 'paused',
  ) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.get(principal, orgId, configId);
    await this.configs.update(config.id, orgId, { status });
    await this.schedules.setStatus(config.id, status);
    return this.configs.findByIdInOrg(config.id, orgId);
  }

  async delete(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.get(principal, orgId, configId);
    await this.configs.delete(config.id, orgId);
  }
}

// ---------------------------------------------------------------------------
// Analysis pipeline
// ---------------------------------------------------------------------------

export type BacklinkRunType =
  | 'summary'
  | 'full_backlink_analysis'
  | 'referring_domains'
  | 'anchors'
  | 'competitor_discovery'
  | 'backlink_gap'
  | 'historical_analysis';

export interface BacklinkAnalysisOutcome {
  runId: string;
  runType: BacklinkRunType;
  status: 'completed' | 'failed';
  providerCost: number | null;
  summarySnapshotId: string | null;
  backlinksStored: number;
  referringDomainsStored: number;
  anchorsStored: number;
  competitorsDiscovered: number;
  gapsStored: number;
  opportunitiesCreated: number;
  alertsCreated: number;
  historyPointsStored: number;
}

interface UsageRecord {
  endpoint: string;
  cost: number | null;
  currency: string | null;
  durationMs: number | null;
  requestedCount: number | null;
  returnedCount: number | null;
}

export class BacklinkAnalysisService {
  constructor(
    private readonly deps: BacklinkAnalysisDeps,
    private readonly jobs: JobService | null,
  ) {}

  /** Creates the run row and dispatches the matching job (async processing). */
  async start(principal: Principal, orgId: string, configId: string, runType: BacklinkRunType) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.deps.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    return this.dispatchRun(orgId, config, runType);
  }

  async dispatchRun(
    orgId: string,
    config: BacklinkConfig,
    runType: BacklinkRunType,
  ): Promise<{ runId: string; jobId: string | null }> {
    const run = await this.deps.runs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      configId: config.id,
      targetDomain: config.targetDomain,
      runType,
    });
    let jobId: string | null = null;
    if (this.jobs) {
      const jobType = jobTypeForRun(runType);
      const { job } = await this.jobs.createJob({
        type: jobType,
        orgId,
        projectId: config.projectId,
        payload: { configId: config.id, runId: run.id, runType },
        idempotencyKey: `backlink:${runType}:${run.id}`,
      });
      await this.jobs.dispatch(job);
      jobId = job.id;
    }
    return { runId: run.id, jobId };
  }

  /** Synchronous executor body: performs the provider calls and persists. */
  async execute(input: {
    orgId: string;
    projectId: string;
    configId: string;
    runId: string;
    userId: string | null;
  }): Promise<BacklinkAnalysisOutcome> {
    const provider = this.deps.provider;
    if (!provider) throw new ProviderRequiredError();
    const config = await this.deps.configs.findByIdInOrg(input.configId, input.orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    if (config.projectId !== input.projectId) {
      throw new NotFoundError('Backlink configuration not found');
    }
    const run = await this.deps.runs.findByIdInOrg(input.runId, input.orgId);
    if (!run || run.configId !== config.id) {
      throw new NotFoundError('Analysis run not found');
    }
    if (run.status === 'completed') {
      return this.emptyOutcome(run.id, run.runType);
    }
    await this.deps.runs.markRunning(run.id);

    const usage: UsageRecord[] = [];
    const outcome: BacklinkAnalysisOutcome = {
      runId: run.id,
      runType: run.runType,
      status: 'completed',
      providerCost: null,
      summarySnapshotId: null,
      backlinksStored: 0,
      referringDomainsStored: 0,
      anchorsStored: 0,
      competitorsDiscovered: 0,
      gapsStored: 0,
      opportunitiesCreated: 0,
      alertsCreated: 0,
      historyPointsStored: 0,
    };

    try {
      const types: BacklinkRunType[] = [run.runType];
      if (run.runType === 'full_backlink_analysis') {
        types.push('referring_domains', 'anchors');
      }
      for (const type of types) {
        if (type === 'summary') {
          outcome.summarySnapshotId = await this.runSummary(config, run.id, provider, usage);
          outcome.alertsCreated += await this.evaluateAlerts(config, run.id, input.userId);
        } else if (type === 'referring_domains') {
          outcome.referringDomainsStored += await this.runReferringDomains(
            config,
            run.id,
            provider,
            usage,
          );
        } else if (type === 'anchors') {
          outcome.anchorsStored += await this.runAnchors(config, run.id, provider, usage);
        } else if (type === 'competitor_discovery') {
          outcome.competitorsDiscovered = await this.runCompetitorDiscovery(
            config,
            run.id,
            provider,
            usage,
          );
        } else if (type === 'backlink_gap') {
          const gap = await this.runGapAnalysis(config, run.id, provider, usage, input.userId);
          outcome.gapsStored = gap.gaps;
          outcome.opportunitiesCreated = gap.opportunities;
        } else if (type === 'historical_analysis') {
          outcome.historyPointsStored = await this.runHistorical(config, run.id, provider, usage);
        }
      }
      // Backlink records are collected as part of summary runs and full analyses.
      if (run.runType === 'summary' || run.runType === 'full_backlink_analysis') {
        outcome.backlinksStored = await this.runBacklinkRecords(config, run.id, provider, usage);
      }
      await this.deps.runs.markCompleted(run.id, null);
      await this.recordUsage(input, usage, null);
      return outcome;
    } catch (error) {
      if (error instanceof DomainError) throw error;
      const providerError =
        error instanceof Error && error.name === 'ProviderError' ? (error as ProviderError) : null;
      const message = providerError
        ? backlinkProviderMessage(providerError)
        : 'The backlink analysis failed unexpectedly.';
      const code: ProviderErrorCode = providerError?.code ?? 'UNKNOWN_PROVIDER_ERROR';
      await this.deps.runs.markFailed(run.id, code, message);
      await this.recordUsage(input, usage, code);
      return { ...outcome, status: 'failed' };
    }
  }

  private emptyOutcome(runId: string, runType: BacklinkRunType): BacklinkAnalysisOutcome {
    return {
      runId,
      runType,
      status: 'completed',
      providerCost: null,
      summarySnapshotId: null,
      backlinksStored: 0,
      referringDomainsStored: 0,
      anchorsStored: 0,
      competitorsDiscovered: 0,
      gapsStored: 0,
      opportunitiesCreated: 0,
      alertsCreated: 0,
      historyPointsStored: 0,
    };
  }

  private async recordUsage(
    input: { orgId: string; projectId: string; userId: string | null },
    usage: UsageRecord[],
    errorCode: ProviderErrorCode | null,
  ): Promise<void> {
    for (const record of usage) {
      await this.deps.usage.create({
        orgId: input.orgId,
        projectId: input.projectId,
        userId: input.userId,
        endpoint: record.endpoint,
        requestId: null,
        operationType: 'backlink_analysis',
        requestedCount: record.requestedCount,
        returnedCount: record.returnedCount,
        providerCost: record.cost === null ? null : String(record.cost),
        currency: record.currency ?? (record.cost === null ? null : 'USD'),
        durationMs: record.durationMs,
        status: errorCode ? 'error' : 'success',
        errorCode,
      });
    }
  }

  private async runSummary(
    config: BacklinkConfig,
    runId: string,
    provider: BacklinksProvider,
    usage: UsageRecord[],
  ): Promise<string | null> {
    const summary = await provider.getBacklinkSummary({
      target: config.targetDomain,
      includeSubdomains: config.includeSubdomains,
      includeIndirectLinks: config.includeIndirectLinks,
      backlinkStatusType: config.backlinkStatusType,
      excludeInternalBacklinks: true,
    });
    usage.push(usageFromProvider(provider, '/backlinks/summary/live', 1));
    const observedAt = nowSeconds();
    const snapshot = await this.deps.summaries.create({
      id: crypto.randomUUID(),
      orgId: config.orgId,
      projectId: config.projectId,
      configId: config.id,
      runId,
      observedAt,
      metrics: {
        backlinks: summary.backlinks,
        referringDomains: summary.referringDomains,
        referringMainDomains: summary.referringMainDomains,
        referringPages: summary.referringPages,
        referringIps: summary.referringIps,
        referringSubnets: summary.referringSubnets,
        dofollowBacklinks: summary.dofollowBacklinks,
        nofollowBacklinks: summary.nofollowBacklinks,
        brokenBacklinks: summary.brokenBacklinks,
        brokenPages: summary.brokenPages,
        newBacklinks: summary.newBacklinks,
        lostBacklinks: summary.lostBacklinks,
        backlinkRank: summary.backlinkRank,
        backlinkSpamScore: summary.backlinkSpamScore,
        targetSpamScore: summary.targetSpamScore,
        additionalMetrics: {
          linkTypes: summary.linkTypes,
          linkFlags: summary.linkFlags,
          tldDistribution: summary.tldDistribution,
          platformTypes: summary.platformTypes,
          semanticLocations: summary.semanticLocations,
          crawledPages: summary.crawledPages,
        },
        provider: provider.name,
        providerDataDate: null,
        providerCost: null,
        currency: null,
      },
    });
    return snapshot.id;
  }

  private async runBacklinkRecords(
    config: BacklinkConfig,
    runId: string,
    provider: BacklinksProvider,
    usage: UsageRecord[],
  ): Promise<number> {
    const page = await provider.getBacklinks({
      target: config.targetDomain,
      limit: config.maxBacklinks,
      backlinkStatusType: config.backlinkStatusType,
      includeSubdomains: config.includeSubdomains,
      excludeInternalBacklinks: true,
    });
    usage.push(usageFromProvider(provider, '/backlinks/backlinks/live', config.maxBacklinks));
    const observedAt = nowSeconds();
    const rows: NewBacklinkRecord[] = page.items.map((item) => ({
      id: crypto.randomUUID(),
      orgId: config.orgId,
      projectId: config.projectId,
      configId: config.id,
      runId,
      dedupKey: backlinkDedupKey({
        sourceUrl: item.sourceUrl,
        targetUrl: item.targetUrl,
        anchorText: item.anchorText,
        linkType: item.linkType,
      }),
      sourceUrl: item.sourceUrl,
      sourceDomain: item.sourceDomain,
      targetUrl: item.targetUrl,
      anchorText: item.anchorText,
      linkType: item.linkType,
      linkAttributes: item.linkAttributes,
      dofollow: item.dofollow,
      backlinkRank: item.backlinkRank,
      pageFromRank: item.pageFromRank,
      domainFromRank: item.domainFromRank,
      spamScore: item.spamScore,
      semanticLocation: item.semanticLocation,
      isNew: item.isNew,
      isLost: item.isLost,
      isBroken: item.isBroken,
      firstSeen: item.firstSeen,
      lastSeen: item.lastSeen,
      providerData: item.raw,
      observedAt,
    }));
    const { inserted } = await this.deps.records.insertMany(rows);
    return inserted;
  }

  private async runReferringDomains(
    config: BacklinkConfig,
    runId: string,
    provider: BacklinksProvider,
    usage: UsageRecord[],
  ): Promise<number> {
    const page = await provider.getReferringDomains({
      target: config.targetDomain,
      limit: config.maxReferringDomains,
      backlinkStatusType: config.backlinkStatusType,
      includeSubdomains: config.includeSubdomains,
      excludeInternalBacklinks: true,
    });
    usage.push(
      usageFromProvider(provider, '/backlinks/referring_domains/live', config.maxReferringDomains),
    );
    const observedAt = nowSeconds();
    const { inserted } = await this.deps.referring.insertMany(
      page.items.map((item) => ({
        orgId: config.orgId,
        projectId: config.projectId,
        configId: config.id,
        runId,
        domain: item.domain,
        normalizedDomain: item.normalizedDomain,
        domainRank: item.domainRank,
        backlinksCount: item.backlinksCount,
        referringPagesCount: item.referringPagesCount,
        dofollowCount: item.dofollowCount,
        nofollowCount: item.nofollowCount,
        spamScore: item.spamScore,
        country: item.country,
        tld: item.tld,
        platformType: item.platformType,
        firstSeen: item.firstSeen,
        lastSeen: item.lastSeen,
        observedAt,
      })),
    );
    return inserted;
  }

  private async runAnchors(
    config: BacklinkConfig,
    runId: string,
    provider: BacklinksProvider,
    usage: UsageRecord[],
  ): Promise<number> {
    const page = await provider.getAnchorTexts({
      target: config.targetDomain,
      limit: config.maxAnchors,
      backlinkStatusType: config.backlinkStatusType,
      includeSubdomains: config.includeSubdomains,
    });
    usage.push(usageFromProvider(provider, '/backlinks/anchors/live', config.maxAnchors));
    const observedAt = nowSeconds();
    const { inserted } = await this.deps.anchors.insertMany(
      page.items.map((item) => ({
        orgId: config.orgId,
        projectId: config.projectId,
        configId: config.id,
        runId,
        anchorText: item.anchorText.length > 0 ? item.anchorText : '(empty)',
        normalizedAnchor: normalizeAnchor(item.anchorText),
        anchorCategory: categorizeAnchor(item.anchorText, config.normalizedDomain),
        backlinksCount: item.backlinksCount,
        referringDomainsCount: item.referringDomainsCount,
        dofollowCount: item.dofollowCount,
        nofollowCount: item.nofollowCount,
        observedAt,
      })),
    );
    return inserted;
  }

  private async runCompetitorDiscovery(
    config: BacklinkConfig,
    runId: string,
    provider: BacklinksProvider,
    usage: UsageRecord[],
  ): Promise<number> {
    const competitors = await provider.discoverBacklinkCompetitors({
      target: config.targetDomain,
      limit: 20,
    });
    usage.push(usageFromProvider(provider, '/backlinks/competitors/live', 20));
    let created = 0;
    for (const competitor of competitors) {
      if (competitor.normalizedDomain === config.normalizedDomain) continue;
      const row = await this.deps.competitors.create({
        id: crypto.randomUUID(),
        orgId: config.orgId,
        projectId: config.projectId,
        configId: config.id,
        competitorId: null,
        domain: competitor.domain,
        normalizedDomain: competitor.normalizedDomain,
        discoverySource: 'provider_discovery',
        classification: 'intersecting',
        summary: {
          competitorRank: competitor.competitorRank,
          intersectingReferringDomains: competitor.intersectingReferringDomains,
          backlinks: competitor.backlinks,
          providerDataDate: competitor.providerDataDate,
        },
      });
      if (row) created += 1;
    }
    return created;
  }

  private async runGapAnalysis(
    config: BacklinkConfig,
    runId: string,
    provider: BacklinksProvider,
    usage: UsageRecord[],
    userId: string | null,
  ): Promise<{ gaps: number; opportunities: number }> {
    const competitors = await this.deps.competitors.listByConfig(config.id);
    const active = competitors.filter((c) => c.status === 'active');
    if (active.length === 0) return { gaps: 0, opportunities: 0 };

    const targets = [config.targetDomain, ...active.map((c) => c.domain)];
    const intersection = await provider.getDomainIntersection({
      targets,
      limit: 100,
      includeSubdomains: config.includeSubdomains,
      excludeInternalBacklinks: true,
    });
    usage.push(usageFromProvider(provider, '/backlinks/domain_intersection/live', targets.length));

    const targetDomains = await this.deps.records.sourceDomains(config.id);
    const observedAt = nowSeconds();
    let gaps = 0;
    let opportunities = 0;

    for (const item of intersection) {
      if (item.normalizedDomain === config.normalizedDomain) continue;
      const competitorCounts: { index: number; count: number }[] = [];
      for (let index = 2; index <= targets.length; index += 1) {
        const count = item.targetBacklinkCounts[String(index)];
        if (typeof count === 'number' && count > 0) {
          competitorCounts.push({ index, count });
        }
      }
      if (competitorCounts.length === 0) continue;
      const targetCount = item.targetBacklinkCounts['1'] ?? 0;
      const targetLinkExists = targetCount > 0 || targetDomains.has(item.normalizedDomain);
      const linkingCompetitors = competitorCounts.length;
      const classification = classifyGap({ targetLinkExists, linkingCompetitors });
      if (classification === 'shared' || classification === 'target_only') continue;

      const spamScore = null;
      const firstSeenDaysAgo = daysAgo(item.lastSeen);
      const gapRows = competitorCounts.map((entry) => ({
        orgId: config.orgId,
        projectId: config.projectId,
        configId: config.id,
        runId,
        competitorId: active[entry.index - 2]?.id ?? null,
        competitorDomain: active[entry.index - 2]?.domain ?? null,
        referringDomain: item.domain,
        normalizedReferringDomain: item.normalizedDomain,
        sourceUrl: null,
        anchorText: null,
        dofollow: null,
        targetLinkExists,
        competitorLinkExists: true,
        referringDomainRank: item.domainRank,
        backlinkCount: entry.count,
        spamScore,
        firstSeen: item.firstSeen,
        lastSeen: item.lastSeen,
        observedAt,
      }));
      const { inserted } = await this.deps.gaps.insertMany(gapRows);
      gaps += inserted;

      if (!targetLinkExists) {
        const score = scoreOpportunity({
          linkingCompetitors,
          domainRank: item.domainRank,
          dofollow: null,
          backlinkCount: Math.max(...competitorCounts.map((c) => c.count)),
          lastSeenDaysAgo: firstSeenDaysAgo,
          spamScore,
        });
        const opportunityType =
          linkingCompetitors > 1 ? 'multi_competitor_domain' : 'competitor_only_domain';
        const created = await this.deps.opportunities.create({
          id: crypto.randomUUID(),
          orgId: config.orgId,
          projectId: config.projectId,
          configId: config.id,
          referringDomain: item.domain,
          normalizedReferringDomain: item.normalizedDomain,
          sourceUrl: null,
          competitorId: active[competitorCounts[0]!.index - 2]?.id ?? null,
          opportunityType,
          opportunityScore: score,
          scoreVersion: OPPORTUNITY_SCORE_VERSION,
          status: 'new',
          priority: score >= 70 ? 'high' : score >= 40 ? 'medium' : 'low',
          notes: null,
          assignedTo: userId,
          discoveredAt: observedAt,
        });
        if (created) opportunities += 1;
      }
    }
    return { gaps, opportunities };
  }

  private async runHistorical(
    config: BacklinkConfig,
    runId: string,
    provider: BacklinksProvider,
    usage: UsageRecord[],
  ): Promise<number> {
    const dateTo = new Date().toISOString().slice(0, 10);
    const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
    const range: BacklinkTimeseriesRange = { dateFrom: yearAgo, dateTo, groupRange: 'month' };
    const [series, newLost] = await Promise.all([
      provider.getBacklinkTimeseries({
        target: config.targetDomain,
        ...range,
      }),
      provider.getNewLostBacklinkTimeseries({
        target: config.targetDomain,
        ...range,
      }),
    ]);
    usage.push(usageFromProvider(provider, '/backlinks/timeseries_summary/live', 12));
    usage.push(usageFromProvider(provider, '/backlinks/timeseries_new_lost_summary/live', 12));
    let stored = 0;
    for (const point of series) {
      const row = await this.deps.history.insert({
        configId: config.id,
        orgId: config.orgId,
        projectId: config.projectId,
        runId,
        endpoint: '/backlinks/timeseries_summary/live',
        targetDomain: config.targetDomain,
        observedDate: point.date,
        metrics: { backlinks: point.backlinks, referringDomains: point.referringDomains },
        provider: provider.name,
      });
      if (row) stored += 1;
    }
    for (const point of newLost) {
      const row = await this.deps.history.insert({
        configId: config.id,
        orgId: config.orgId,
        projectId: config.projectId,
        runId,
        endpoint: '/backlinks/timeseries_new_lost_summary/live',
        targetDomain: config.targetDomain,
        observedDate: point.date,
        metrics: {
          newBacklinks: point.newBacklinks,
          lostBacklinks: point.lostBacklinks,
          newReferringDomains: point.newReferringDomains,
          lostReferringDomains: point.lostReferringDomains,
        },
        provider: provider.name,
      });
      if (row) stored += 1;
    }
    return stored;
  }

  private async evaluateAlerts(
    config: BacklinkConfig,
    _runId: string,
    _userId: string | null,
  ): Promise<number> {
    const rules = await this.deps.alerts.enabledRulesForConfig(config.id);
    if (rules.length === 0) return 0;
    const current = await this.deps.summaries.latest(config.id);
    const previous = current
      ? await this.deps.summaries.previousBefore(config.id, current.observedAt)
      : null;
    if (!current || !previous) return 0;
    let created = 0;
    const checks: {
      type: BacklinkAlertRule['alertType'];
      metric: string;
      previous: number | null;
      current: number | null;
      /** 'decrease' fires when current dropped below previous - threshold. */
      direction: 'decrease' | 'increase' | 'boolean';
    }[] = [
      {
        type: 'backlink_loss',
        metric: 'backlinks',
        previous: previous.backlinks,
        current: current.backlinks,
        direction: 'decrease',
      },
      {
        type: 'backlink_gain',
        metric: 'backlinks',
        previous: previous.backlinks,
        current: current.backlinks,
        direction: 'increase',
      },
      {
        type: 'referring_domain_loss',
        metric: 'referringDomains',
        previous: previous.referringDomains,
        current: current.referringDomains,
        direction: 'decrease',
      },
      {
        type: 'new_referring_domain',
        metric: 'referringDomains',
        previous: previous.referringDomains,
        current: current.referringDomains,
        direction: 'increase',
      },
      {
        type: 'dofollow_loss',
        metric: 'dofollowBacklinks',
        previous: previous.dofollowBacklinks,
        current: current.dofollowBacklinks,
        direction: 'decrease',
      },
      {
        type: 'spam_score_increase',
        metric: 'backlinkSpamScore',
        previous: previous.backlinkSpamScore,
        current: current.backlinkSpamScore,
        direction: 'increase',
      },
      {
        type: 'broken_backlink',
        metric: 'brokenBacklinks',
        previous: previous.brokenBacklinks,
        current: current.brokenBacklinks,
        direction: 'increase',
      },
    ];
    for (const rule of rules) {
      const check = checks.find((entry) => entry.type === rule.alertType);
      if (!check) continue;
      const { fired, dedupKey } = alertDecision(rule, check);
      if (!fired) continue;
      const row = await this.deps.alerts.createEvent({
        id: crypto.randomUUID(),
        orgId: config.orgId,
        projectId: config.projectId,
        ruleId: rule.id,
        configId: config.id,
        eventType: rule.alertType,
        metric: check.metric,
        previousValue: check.previous,
        currentValue: check.current,
        dedupKey,
      });
      if (row) created += 1;
    }
    return created;
  }

  async overview(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.deps.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    const [latest, previous] = await Promise.all([
      this.deps.summaries.latest(config.id),
      this.deps.summaries
        .latest(config.id)
        .then((snapshot) =>
          snapshot ? this.deps.summaries.previousBefore(config.id, snapshot.observedAt) : null,
        ),
    ]);
    return { config, latest, previous };
  }
}

export interface ProviderHistoryRepositoryLike {
  insert(input: {
    configId: string;
    orgId: string;
    projectId: string;
    runId: string;
    endpoint: string;
    targetDomain: string;
    observedDate: string;
    metrics: Record<string, unknown>;
    provider: string;
  }): Promise<boolean>;
}

interface BacklinkTimeseriesRange {
  dateFrom: string;
  dateTo: string;
  groupRange: 'day' | 'week' | 'month';
}

function usageFromProvider(
  provider: BacklinksProvider,
  fallbackEndpoint: string,
  requestedCount: number | null,
): UsageRecord {
  const info = takeUsage(provider);
  return {
    endpoint: info?.endpoint ?? fallbackEndpoint,
    cost: info?.cost ?? null,
    currency: info?.currency ?? null,
    durationMs: info?.durationMs ?? null,
    requestedCount,
    returnedCount: null,
  };
}

function daysAgo(dateString: string | null): number | null {
  if (!dateString) return null;
  const parsed = Date.parse(dateString.replace(' ', 'T').replace(/\s\+\d{2}:\d{2}$|Z$/, 'Z'));
  if (Number.isNaN(parsed)) return null;
  return Math.max(0, Math.floor((Date.now() - parsed) / 86_400_000));
}

function alertDecision(
  rule: BacklinkAlertRule,
  check: {
    metric: string;
    previous: number | null;
    current: number | null;
    direction: 'decrease' | 'increase' | 'boolean';
  },
): { fired: boolean; dedupKey: string } {
  const { previous, current, direction } = check;
  if (previous === null || current === null) {
    return { fired: false, dedupKey: '' };
  }
  const delta = current - previous;
  const threshold = rule.threshold;
  const fired =
    direction === 'decrease'
      ? delta <= -threshold
      : direction === 'increase'
        ? delta >= threshold
        : current > 0 && previous === 0;
  return {
    fired,
    dedupKey: `${check.metric}:${previous}:${current}`,
  };
}

function jobTypeForRun(runType: BacklinkRunType): BacklinkJobType {
  switch (runType) {
    case 'summary':
    case 'full_backlink_analysis':
      return runType === 'summary' ? BACKLINK_JOB_TYPES.summary : BACKLINK_JOB_TYPES.collection;
    case 'referring_domains':
      return BACKLINK_JOB_TYPES.referringDomains;
    case 'anchors':
      return BACKLINK_JOB_TYPES.anchors;
    case 'competitor_discovery':
      return BACKLINK_JOB_TYPES.competitorDiscovery;
    case 'backlink_gap':
      return BACKLINK_JOB_TYPES.gapAnalysis;
    case 'historical_analysis':
      return BACKLINK_JOB_TYPES.historical;
  }
}

export type { NormalizedBacklinkSummary };

// ---------------------------------------------------------------------------
// Queries / analytics
// ---------------------------------------------------------------------------

export class BacklinkQueryService {
  constructor(
    private readonly configs: BacklinkConfigRepository,
    private readonly runs: BacklinkRunRepository,
    private readonly summaries: BacklinkSummaryRepository,
    private readonly records: BacklinkRecordRepository,
    private readonly referring: ReferringDomainRepositoryImpl,
    private readonly anchors: AnchorRepositoryImpl,
    private readonly history: ProviderHistoryRepositoryImpl,
    private readonly gaps: BacklinkGapRepository,
    private readonly projects: ProjectService,
  ) {}

  async listGaps(
    principal: Principal,
    orgId: string,
    configId: string,
    options: { limit?: number | undefined; offset?: number | undefined } = {},
  ) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.getConfig(orgId, configId);
    return this.gaps.listByConfig(config.id, options);
  }

  async links(
    principal: Principal,
    orgId: string,
    configId: string,
    options: {
      status?: 'new' | 'lost' | 'broken' | undefined;
      search?: string | undefined;
      dofollow?: boolean | undefined;
      limit?: number | undefined;
      offset?: number | undefined;
      orderBy?: 'observed' | 'rank' | 'spam' | undefined;
    },
  ) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.getConfig(orgId, configId);
    return this.records.listByConfig(config.id, options);
  }

  async referringDomains(
    principal: Principal,
    orgId: string,
    configId: string,
    options: {
      search?: string | undefined;
      limit?: number | undefined;
      offset?: number | undefined;
      orderBy?: 'rank' | 'backlinks' | 'observed' | undefined;
    },
  ) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.getConfig(orgId, configId);
    return this.referring.listByConfig(config.id, options);
  }

  async listAnchors(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.getConfig(orgId, configId);
    return this.anchors.listByConfig(config.id, 200);
  }

  async listRuns(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.getConfig(orgId, configId);
    return this.runs.listByConfig(config.id);
  }

  /** Application-collected history (summary snapshots). */
  async snapshotHistory(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.getConfig(orgId, configId);
    return this.summaries.listByConfig(config.id);
  }

  /** Provider-supplied history (provenance: endpoint + observation date). */
  async providerHistory(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    const config = await this.getConfig(orgId, configId);
    return this.history.listByConfig(config.id);
  }

  async getConfig(orgId: string, configId: string) {
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    return config;
  }
}

// ---------------------------------------------------------------------------
// Competitors, opportunities, alerts, exports, scheduling
// ---------------------------------------------------------------------------

export class BacklinkCompetitorService {
  constructor(
    private readonly configs: BacklinkConfigRepository,
    private readonly competitors: BacklinkCompetitorRepository,
    private readonly projects: ProjectService,
  ) {}

  async list(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    await this.getConfig(orgId, configId);
    return this.competitors.listByConfig(configId);
  }

  async add(
    principal: Principal,
    orgId: string,
    configId: string,
    input: {
      domain: string;
      classification?: 'direct' | 'intersecting' | 'monitoring' | undefined;
    },
  ) {
    assertCan(principal, orgId, 'project:create');
    const config = await this.getConfig(orgId, configId);
    const parsed = parseBacklinkTarget(input.domain, 'domain');
    if (!parsed) throw new ValidationError('Competitor domain is not a valid hostname');
    if (parsed.normalizedDomain === config.normalizedDomain) {
      throw new ValidationError('The competitor domain equals the configured target domain');
    }
    const created = await this.competitors.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      configId: config.id,
      competitorId: null,
      domain: parsed.target,
      normalizedDomain: parsed.normalizedDomain,
      discoverySource: 'manual',
      classification: input.classification ?? 'monitoring',
      summary: null,
    });
    if (!created) throw new ConflictError('This competitor is already registered');
    return created;
  }

  async setStatus(
    principal: Principal,
    orgId: string,
    competitorId: string,
    status: 'active' | 'paused',
  ) {
    assertCan(principal, orgId, 'project:create');
    const competitor = await this.getCompetitor(orgId, competitorId);
    await this.competitors.update(competitor.id, orgId, { status });
    return this.competitors.findByIdInOrg(competitor.id, orgId);
  }

  async delete(principal: Principal, orgId: string, competitorId: string) {
    assertCan(principal, orgId, 'project:create');
    const competitor = await this.getCompetitor(orgId, competitorId);
    await this.competitors.delete(competitor.id, orgId);
  }

  /** Stored-profile comparison (no extra provider calls). */
  async compare(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    await this.getConfig(orgId, configId);
    const profiles = await this.competitors.listByConfig(configId);
    return profiles.map((profile) => ({
      id: profile.id,
      domain: profile.domain,
      classification: profile.classification,
      status: profile.status,
      metrics: profile.summary,
    }));
  }

  private async getConfig(orgId: string, configId: string) {
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    return config;
  }

  private async getCompetitor(orgId: string, competitorId: string) {
    const competitor = await this.competitors.findByIdInOrg(competitorId, orgId);
    if (!competitor) throw new NotFoundError('Backlink competitor not found');
    return competitor;
  }
}

export class BacklinkOpportunityService {
  constructor(
    private readonly configs: BacklinkConfigRepository,
    private readonly opportunities: BacklinkOpportunityRepository,
    private readonly projects: ProjectService,
  ) {}

  async list(
    principal: Principal,
    orgId: string,
    configId: string,
    options: {
      status?: BacklinkOpportunity['status'] | undefined;
      limit?: number | undefined;
      offset?: number | undefined;
    },
  ) {
    assertCan(principal, orgId, 'project:read');
    await this.getConfig(orgId, configId);
    return this.opportunities.listByConfig(configId, options);
  }

  async update(
    principal: Principal,
    orgId: string,
    opportunityId: string,
    patch: {
      status?: BacklinkOpportunity['status'] | undefined;
      priority?: 'low' | 'medium' | 'high' | undefined;
      notes?: string | null | undefined;
      assignedTo?: string | null | undefined;
    },
  ) {
    assertCan(principal, orgId, 'project:create');
    const opportunity = await this.opportunities.findByIdInOrg(opportunityId, orgId);
    if (!opportunity) throw new NotFoundError('Opportunity not found');
    const update: Partial<
      Pick<BacklinkOpportunity, 'status' | 'priority' | 'notes' | 'assignedTo'>
    > = {
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.priority !== undefined ? { priority: patch.priority } : {}),
      ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
      ...(patch.assignedTo !== undefined ? { assignedTo: patch.assignedTo } : {}),
    };
    await this.opportunities.update(opportunity.id, orgId, update);
    return this.opportunities.findByIdInOrg(opportunity.id, orgId);
  }

  async delete(principal: Principal, orgId: string, opportunityId: string) {
    assertCan(principal, orgId, 'project:create');
    const opportunity = await this.opportunities.findByIdInOrg(opportunityId, orgId);
    if (!opportunity) throw new NotFoundError('Opportunity not found');
    await this.opportunities.delete(opportunity.id, orgId);
  }

  private async getConfig(orgId: string, configId: string) {
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    return config;
  }
}

export class BacklinkAlertService {
  constructor(
    private readonly configs: BacklinkConfigRepository,
    private readonly alerts: BacklinkAlertRepository,
    private readonly projects: ProjectService,
  ) {}

  async listRules(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    await this.getConfig(orgId, configId);
    return this.alerts.listRulesByConfig(configId);
  }

  async createRule(
    principal: Principal,
    orgId: string,
    configId: string,
    input: { alertType: BacklinkAlertRule['alertType']; threshold: number },
  ) {
    assertCan(principal, orgId, 'project:create');
    await this.getConfig(orgId, configId);
    if (input.threshold < 1 || input.threshold > 100_000) {
      throw new ValidationError('Threshold must be between 1 and 100000');
    }
    return this.alerts.createRule({
      id: crypto.randomUUID(),
      orgId,
      projectId: (await this.configs.findByIdInOrg(configId, orgId))!.projectId,
      configId,
      alertType: input.alertType,
      threshold: input.threshold,
    });
  }

  async updateRule(
    principal: Principal,
    orgId: string,
    ruleId: string,
    patch: { threshold?: number | undefined; enabled?: boolean | undefined },
  ) {
    assertCan(principal, orgId, 'project:create');
    const rule = await this.alerts.findRule(ruleId, orgId);
    if (!rule) throw new NotFoundError('Alert rule not found');
    if (patch.threshold !== undefined && (patch.threshold < 1 || patch.threshold > 100_000)) {
      throw new ValidationError('Threshold must be between 1 and 100000');
    }
    await this.alerts.updateRule(rule.id, orgId, patch);
  }

  async listEvents(principal: Principal, orgId: string, configId: string) {
    assertCan(principal, orgId, 'project:read');
    await this.getConfig(orgId, configId);
    return this.alerts.listEventsByConfig(configId);
  }

  async acknowledge(principal: Principal, orgId: string, eventId: string) {
    assertCan(principal, orgId, 'project:create');
    const event = await this.alerts.findEvent(eventId, orgId);
    if (!event) throw new NotFoundError('Alert event not found');
    await this.alerts.acknowledge(event.id, orgId);
  }

  private async getConfig(orgId: string, configId: string) {
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    return config;
  }
}

export class BacklinkSchedulingService {
  constructor(
    private readonly configs: BacklinkConfigRepository,
    private readonly schedules: BacklinkScheduleRepository,
    private readonly jobs: JobService,
  ) {}

  /**
   * Cron task body: enqueue one full-backlink-analysis job per due config.
   * Duplicate-dispatch prevention: idempotency key
   * `backlink:scheduled:<configId>:<scheduledFor>` + schedule advanced first.
   */
  async dispatchDue(now: number): Promise<{ dispatched: number; configs: number }> {
    const dueSchedules = await this.schedules.listDue(now);
    let dispatched = 0;
    const touched = new Set<string>();
    for (const schedule of dueSchedules) {
      const config = await this.configs.findByIdInOrg(schedule.configId, schedule.orgId);
      if (!config || config.status !== 'active') {
        const frequency = config?.frequency === 'daily' ? 'daily' : 'weekly';
        await this.schedules.markRun(schedule.id, now, now + FREQUENCY_SECONDS[frequency]);
        continue;
      }
      const idempotencyKey = `backlink:scheduled:${config.id}:${schedule.nextRunAt}`;
      const { job } = await this.jobs.createJob({
        type: BACKLINK_JOB_TYPES.collection,
        orgId: config.orgId,
        projectId: config.projectId,
        payload: {
          configId: config.id,
          runType: 'full_backlink_analysis',
          scheduledFor: schedule.nextRunAt,
        },
        idempotencyKey,
        maxAttempts: 3,
      });
      if (job.status === 'pending') {
        await this.jobs.dispatch(job);
        dispatched += 1;
      }
      touched.add(config.id);
      const nextRunAt = now + FREQUENCY_SECONDS[config.frequency === 'daily' ? 'daily' : 'weekly'];
      await this.schedules.markRun(schedule.id, now, nextRunAt);
      await this.configs.update(config.id, config.orgId, { nextRunAt });
    }
    return { dispatched, configs: touched.size };
  }
}

export class BacklinkExportService {
  constructor(
    private readonly configs: BacklinkConfigRepository,
    private readonly records: BacklinkRecordRepository,
    private readonly referring: ReferringDomainRepositoryImpl,
    private readonly anchors: AnchorRepositoryImpl,
    private readonly gaps: BacklinkGapRepository,
    private readonly opportunities: BacklinkOpportunityRepository,
    private readonly exports: BacklinkExportRepository,
    private readonly storage: StorageAdapter | null,
    private readonly projects: ProjectService,
  ) {}

  async create(
    principal: Principal,
    orgId: string,
    input: { configId: string; exportKind: BacklinkExport['exportKind'] },
  ): Promise<{ id: string; fileName: string; csv: string }> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(input.configId, orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    const rows = await this.buildRows(config.id, input.exportKind);
    const lines = [CSV_HEADERS[input.exportKind].join(',')];
    for (const row of rows.slice(0, MAX_LIMIT)) {
      lines.push(row.map((cell) => escapeCsv(cell)).join(','));
    }
    const csv = `${lines.join('\r\n')}\r\n`;
    const fileName = `backlinks-${input.exportKind}-${config.normalizedDomain}-${new Date().toISOString().slice(0, 10)}.csv`;
    const record = await this.exports.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      userId: principal.userId,
      configId: config.id,
      exportKind: input.exportKind,
    });
    if (rows.length > MAX_LIMIT && this.storage) {
      const key = buildStorageKey(orgId, config.projectId, 'backlink-exports', `${record.id}.csv`);
      await this.storage.put(key, csv, 'text/csv');
      await this.exports.complete(record.id, key, fileName, rows.length, csv.length);
    } else {
      await this.exports.complete(record.id, null, fileName, rows.length, csv.length);
    }
    return { id: record.id, fileName, csv };
  }

  async download(principal: Principal, orgId: string, exportId: string) {
    assertCan(principal, orgId, 'project:read');
    const record = await this.exports.findByIdInOrg(exportId, orgId);
    if (!record) throw new NotFoundError('Export not found');
    if (record.status !== 'completed') {
      throw new ConflictError('Export is not ready for download');
    }
    if (record.storageKey && this.storage) {
      const object = await this.storage.get(record.storageKey);
      if (!object) throw new NotFoundError('Export file is no longer available');
      return {
        fileName: record.fileName ?? 'backlink-export.csv',
        csv: await storedObjectText(object),
      };
    }
    const config = await this.configs.findByIdInOrg(record.configId, orgId);
    if (!config) throw new NotFoundError('Backlink configuration not found');
    const rows = await this.buildRows(config.id, record.exportKind);
    const lines = [CSV_HEADERS[record.exportKind].join(',')];
    for (const row of rows.slice(0, MAX_LIMIT)) {
      lines.push(row.map((cell) => escapeCsv(cell)).join(','));
    }
    return {
      fileName: record.fileName ?? 'backlink-export.csv',
      csv: `${lines.join('\r\n')}\r\n`,
    };
  }

  private async buildRows(
    configId: string,
    kind: BacklinkExport['exportKind'],
  ): Promise<string[][]> {
    if (kind === 'backlinks') {
      const { items } = await this.records.listByConfig(configId, { limit: MAX_LIMIT });
      return items.map((item) => [
        item.sourceUrl,
        item.sourceDomain,
        item.targetUrl,
        item.anchorText ?? '',
        item.linkType ?? '',
        item.dofollow === null ? '' : item.dofollow ? 'yes' : 'no',
        item.backlinkRank === null ? '' : String(item.backlinkRank),
        item.spamScore === null ? '' : String(item.spamScore),
        item.isNew ? 'new' : item.isLost ? 'lost' : item.isBroken ? 'broken' : 'live',
        item.firstSeen ?? '',
        item.lastSeen ?? '',
      ]);
    }
    if (kind === 'referring_domains') {
      const { items } = await this.referring.listByConfig(configId, {
        limit: MAX_LIMIT,
        orderBy: 'rank',
      });
      return items.map((item) => [
        item.domain,
        str(item.domainRank),
        str(item.backlinksCount),
        str(item.dofollowCount),
        str(item.nofollowCount),
        str(item.spamScore),
        item.country ?? '',
        item.firstSeen ?? '',
        item.lastSeen ?? '',
      ]);
    }
    if (kind === 'anchors') {
      const items = await this.anchors.listByConfig(configId, MAX_LIMIT);
      return items.map((item) => [
        item.anchorText,
        item.anchorCategory ?? '',
        str(item.backlinksCount),
        str(item.referringDomainsCount),
      ]);
    }
    if (kind === 'gaps') {
      const { items } = await this.gaps.listByConfig(configId, { limit: MAX_LIMIT });
      return items.map((item) => [
        item.referringDomain,
        item.competitorDomain ?? '',
        item.targetLinkExists ? 'yes' : 'no',
        str(item.referringDomainRank),
        str(item.backlinkCount),
        str(item.spamScore),
        item.lastSeen ?? '',
      ]);
    }
    const { items } = await this.opportunities.listByConfig(configId, { limit: MAX_LIMIT });
    return items.map((item) => [
      item.referringDomain,
      item.opportunityType,
      item.opportunityScore === null ? '' : String(item.opportunityScore),
      item.scoreVersion,
      item.priority,
      item.status,
      item.assignedTo ?? '',
      item.notes ?? '',
      new Date(item.discoveredAt * 1000).toISOString(),
    ]);
  }
}

type ReferringDomainRepositoryImpl = ReferringDomainRepositoryLike;

type AnchorRepositoryImpl = AnchorRepositoryLike;

type ProviderHistoryRepositoryImpl = ProviderHistoryRepositoryLike & {
  listByConfig(configId: string, limit?: number): Promise<BacklinkProviderHistory[]>;
};

const CSV_HEADERS: Record<BacklinkExport['exportKind'], string[]> = {
  backlinks: [
    'source_url',
    'source_domain',
    'target_url',
    'anchor_text',
    'link_type',
    'dofollow',
    'backlink_rank',
    'spam_score',
    'status',
    'first_seen',
    'last_seen',
  ],
  referring_domains: [
    'domain',
    'domain_rank',
    'backlinks',
    'dofollow',
    'nofollow',
    'spam_score',
    'country',
    'first_seen',
    'last_seen',
  ],
  anchors: ['anchor_text', 'category', 'backlinks', 'referring_domains'],
  gaps: [
    'referring_domain',
    'competitor_domain',
    'target_link_exists',
    'domain_rank',
    'backlinks',
    'spam_score',
    'last_seen',
  ],
  opportunities: [
    'referring_domain',
    'opportunity_type',
    'score',
    'score_version',
    'priority',
    'status',
    'assigned_to',
    'notes',
    'discovered_at',
  ],
};

async function storedObjectText(object: StoredObject): Promise<string> {
  const { body } = object;
  if (typeof body === 'string') return body;
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(body);
  return new Response(body as ReadableStream<Uint8Array>).text();
}

function str(value: unknown): string {
  return value === null || value === undefined ? '' : String(value);
}

function escapeCsv(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  if (/[",\n\r]/.test(v)) v = `"${v.replace(/"/g, '""')}"`;
  return v;
}

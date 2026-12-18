/**
 * Keyword research application services (Phase 2).
 *
 * Orchestrates: authorization → research record → provider call →
 * normalization → persistence → usage record → status update. Both the HTTP
 * handlers and future queue consumers call these same services, and the
 * persistence path is identical for synchronous and asynchronous execution.
 *
 * Provider errors are translated into safe domain errors; the raw provider
 * message is logged server-side only, never returned to the client.
 */

import { NotFoundError, DomainError, ForbiddenError } from '@/server/domain/errors';
import { assertCan } from '@/server/domain/authorization';
import { hasRole, type Principal } from '@/server/domain/principal';
import { locationName } from '@/lib/geo';
import type { ProjectService } from './project-service';
import type {
  KeywordResearchRepository,
  ProviderUsageRepository,
} from '@/server/infrastructure/db/keyword-research-repository';
import { type NewUsageEvent } from '@/server/infrastructure/db/keyword-research-repository';
import {
  ProviderError,
  type KeywordMetricsInput,
  type KeywordResearchProvider,
  type KeywordSuggestionsInput,
  type NormalizedKeywordResult,
  type NormalizedSerpResult,
  type ProviderUsageInfo,
  type SerpResearchInput,
} from '@/server/providers/types';
import type { KeywordResearch, KeywordResult, SerpItem, SerpSnapshot } from '@/db/schema';

export class ProviderNotConfiguredError extends DomainError {
  constructor() {
    super(
      'The keyword research provider is not configured. Ask the administrator to set the DataForSEO credentials.',
    );
    this.name = 'ProviderNotConfiguredError';
  }
}

/** Safe, user-displayable message for a provider failure. */
export function safeProviderMessage(error: ProviderError): string {
  switch (error.code) {
    case 'INVALID_CREDENTIALS':
      return 'DataForSEO authentication failed. Check the provider credentials configured by the administrator.';
    case 'INSUFFICIENT_BALANCE':
      return 'The research provider account has insufficient balance. Contact the administrator.';
    case 'RATE_LIMITED':
      return 'The research provider is rate limiting requests. Try again shortly.';
    case 'NO_RESULTS':
      return 'The research returned no results for this keyword and market.';
    case 'PROVIDER_TIMEOUT':
    case 'PROVIDER_UNAVAILABLE':
      return 'The research provider is temporarily unavailable. Try again shortly.';
    case 'INVALID_REQUEST':
      return 'The research request was rejected by the provider. Check the keyword, location, and language.';
    default:
      return 'The research provider returned an unexpected error. Try again later.';
  }
}

export interface ResearchRunResult {
  research: KeywordResearch;
  results: KeywordResult[];
  serp: { snapshot: SerpSnapshot; items: SerpItem[] } | null;
}

interface RunContext {
  principal: Principal;
  orgId: string;
  projectId: string | null;
  locationCode: number;
  languageCode: string;
  research: KeywordResearch;
}

export class KeywordResearchService {
  constructor(
    private readonly provider: KeywordResearchProvider | null,
    private readonly researches: KeywordResearchRepository,
    private readonly usage: ProviderUsageRepository,
    private readonly projects: ProjectService,
  ) {}

  async runSuggestions(
    principal: Principal,
    input: {
      orgId: string;
      projectId?: string | null | undefined;
      keyword: string;
      locationCode: number;
      languageCode: string;
      limit: number;
      offset: number;
      includeSeedKeyword: boolean;
      includeSerpInfo: boolean;
    },
  ): Promise<ResearchRunResult> {
    assertCan(principal, input.orgId, 'project:read');
    const provider = this.requireProvider();
    const ctx = await this.startResearch(principal, {
      orgId: input.orgId,
      projectId: input.projectId ?? null,
      locationCode: input.locationCode,
      languageCode: input.languageCode,
      seedKeyword: input.keyword,
      researchType: 'suggestions',
    });
    const providerInput: KeywordSuggestionsInput = {
      keyword: input.keyword,
      locationCode: input.locationCode,
      languageCode: input.languageCode,
      limit: input.limit,
      offset: input.offset,
      includeSeedKeyword: input.includeSeedKeyword,
      includeSerpInfo: input.includeSerpInfo,
    };
    try {
      const normalized = await provider.getSuggestions(providerInput);
      return await this.persistKeywordResults(ctx, provider, normalized);
    } catch (error) {
      await this.recordFailure(ctx, provider, error);
      throw this.toDomainError(error);
    }
  }

  async runMetrics(
    principal: Principal,
    input: {
      orgId: string;
      projectId?: string | null | undefined;
      keywords: string[];
      locationCode: number;
      languageCode: string;
      includeSerpInfo: boolean;
      includeMonthlySearches: boolean;
    },
  ): Promise<ResearchRunResult> {
    assertCan(principal, input.orgId, 'project:read');
    const provider = this.requireProvider();
    const ctx = await this.startResearch(principal, {
      orgId: input.orgId,
      projectId: input.projectId ?? null,
      locationCode: input.locationCode,
      languageCode: input.languageCode,
      seedKeyword: input.keywords.slice(0, 5).join(', '),
      researchType: 'metrics',
    });
    const providerInput: KeywordMetricsInput = {
      keywords: input.keywords,
      locationCode: input.locationCode,
      languageCode: input.languageCode,
      includeSerpInfo: input.includeSerpInfo,
      includeMonthlySearches: input.includeMonthlySearches,
    };
    try {
      const normalized = await provider.getMetrics(providerInput);
      return await this.persistKeywordResults(ctx, provider, normalized);
    } catch (error) {
      await this.recordFailure(ctx, provider, error);
      throw this.toDomainError(error);
    }
  }

  async runSerp(
    principal: Principal,
    input: {
      orgId: string;
      projectId?: string | null | undefined;
      keyword: string;
      locationCode: number;
      languageCode: string;
      device: 'desktop' | 'mobile';
      depth: number;
    },
  ): Promise<ResearchRunResult> {
    assertCan(principal, input.orgId, 'project:read');
    const provider = this.requireProvider();
    const ctx = await this.startResearch(principal, {
      orgId: input.orgId,
      projectId: input.projectId ?? null,
      locationCode: input.locationCode,
      languageCode: input.languageCode,
      seedKeyword: input.keyword,
      researchType: 'serp',
    });
    const providerInput: SerpResearchInput = {
      keyword: input.keyword,
      locationCode: input.locationCode,
      languageCode: input.languageCode,
      device: input.device,
      depth: input.depth,
    };
    try {
      const serp: NormalizedSerpResult = await provider.getSerp(providerInput);
      await this.researches.saveSerp(ctx.research, serp);
      await this.recordUsage(ctx, provider, serp.items.length, 'success', null, 1);
      await this.researches.complete(ctx.research.id, serp.items.length);
      const saved = await this.researches.getSerpSnapshot(ctx.orgId, ctx.research.id);
      return {
        research: { ...ctx.research, status: 'completed', totalResults: serp.items.length },
        results: [],
        serp: saved,
      };
    } catch (error) {
      await this.recordFailure(ctx, provider, error);
      throw this.toDomainError(error);
    }
  }

  private requireProvider(): KeywordResearchProvider {
    if (!this.provider) throw new ProviderNotConfiguredError();
    return this.provider;
  }

  private async startResearch(
    principal: Principal,
    input: {
      orgId: string;
      projectId: string | null;
      locationCode: number;
      languageCode: string;
      seedKeyword: string;
      researchType: 'suggestions' | 'metrics' | 'serp';
    },
  ): Promise<RunContext> {
    let projectId: string | null = null;
    if (input.projectId) {
      const project = await this.projects.get(principal, input.orgId, input.projectId);
      projectId = project.id;
    }
    const research = await this.researches.create({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      projectId,
      userId: principal.userId,
      seedKeyword: input.seedKeyword,
      researchType: input.researchType,
      locationCode: input.locationCode,
      locationName: locationName(input.locationCode),
      languageCode: input.languageCode,
    });
    return {
      principal,
      orgId: input.orgId,
      projectId,
      locationCode: input.locationCode,
      languageCode: input.languageCode,
      research,
    };
  }

  private async persistKeywordResults(
    ctx: RunContext,
    provider: KeywordResearchProvider,
    normalized: NormalizedKeywordResult[],
  ): Promise<ResearchRunResult> {
    await this.researches.insertResults(ctx.research, normalized);
    await this.researches.insertMetricsSnapshots(ctx.orgId, ctx.projectId, normalized);
    await this.recordUsage(ctx, provider, normalized.length, 'success', null);
    await this.researches.complete(ctx.research.id, normalized.length);
    const results = await this.researches.listResults(ctx.research.id);
    return {
      research: { ...ctx.research, status: 'completed', totalResults: normalized.length },
      results,
      serp: null,
    };
  }

  private async recordUsage(
    ctx: RunContext,
    provider: KeywordResearchProvider,
    returnedCount: number,
    status: 'success' | 'error',
    errorCode: NewUsageEvent['errorCode'],
    requestedCount?: number,
  ): Promise<void> {
    const info: ProviderUsageInfo | null = provider.takeLastUsage?.() ?? null;
    await this.usage.create({
      orgId: ctx.orgId,
      projectId: ctx.projectId,
      userId: ctx.research.userId,
      endpoint: info?.endpoint ?? 'unknown',
      requestId: null,
      operationType: ctx.research.researchType,
      requestedCount: requestedCount ?? returnedCount,
      returnedCount: status === 'success' ? returnedCount : null,
      providerCost:
        info && info.cost !== null && info.cost !== undefined ? String(info.cost) : null,
      currency: info?.currency ?? null,
      durationMs: info?.durationMs ?? null,
      status,
      errorCode,
    });
  }

  private async recordFailure(
    ctx: RunContext,
    provider: KeywordResearchProvider,
    error: unknown,
  ): Promise<void> {
    const code = error instanceof ProviderError ? error.code : 'UNKNOWN_PROVIDER_ERROR';
    await this.recordUsage(ctx, provider, 0, 'error', code);
    await this.researches.fail(ctx.research.id);
  }

  private toDomainError(error: unknown): Error {
    if (error instanceof ProviderError) {
      return new DomainError(safeProviderMessage(error));
    }
    return error instanceof Error ? error : new Error(String(error));
  }
}

export interface HistoryFilters {
  researchType?: 'suggestions' | 'metrics' | 'serp' | undefined;
  projectId?: string | undefined;
  createdAfter?: number | undefined;
  createdBefore?: number | undefined;
  page: number;
  pageSize: number;
}

export class ResearchHistoryService {
  constructor(
    private readonly researches: KeywordResearchRepository,
    private readonly projects: ProjectService,
  ) {}

  async list(principal: Principal, orgId: string, filters: HistoryFilters) {
    assertCan(principal, orgId, 'project:read');
    const pageSize = Math.min(Math.max(filters.pageSize, 1), 100);
    const page = Math.max(filters.page, 1);
    const { items, total } = await this.researches.listByOrg(orgId, {
      ...(filters.researchType ? { researchType: filters.researchType } : {}),
      ...(filters.projectId ? { projectId: filters.projectId } : {}),
      ...(filters.createdAfter !== undefined ? { createdAfter: filters.createdAfter } : {}),
      ...(filters.createdBefore !== undefined ? { createdBefore: filters.createdBefore } : {}),
      limit: pageSize,
      offset: (page - 1) * pageSize,
    });
    return { items, total, page, pageSize };
  }

  /** Reopening stored research never triggers a provider call. */
  async get(principal: Principal, orgId: string, researchId: string): Promise<ResearchRunResult> {
    assertCan(principal, orgId, 'project:read');
    const research = await this.researches.findByIdInOrg(orgId, researchId);
    if (!research) throw new NotFoundError('Research not found');
    if (research.researchType === 'serp') {
      const serp = await this.researches.getSerpSnapshot(orgId, researchId);
      return { research, results: [], serp };
    }
    const results = await this.researches.listResults(researchId);
    return { research, results, serp: null };
  }

  /** Results for export — org-scoped, no provider interaction. */
  async resultsForExport(principal: Principal, orgId: string, researchId: string) {
    assertCan(principal, orgId, 'project:read');
    const research = await this.researches.findByIdInOrg(orgId, researchId);
    if (!research) throw new NotFoundError('Research not found');
    const results = await this.researches.listResults(researchId);
    return { research, results };
  }
}

export interface UsageSummary {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  keywordsResearched: number;
  totalCost: number | null;
  byEndpoint: { endpoint: string; requests: number; cost: number | null }[];
  byProject: { projectId: string | null; requests: number; cost: number | null }[];
}

export class ProviderUsageService {
  constructor(private readonly usage: ProviderUsageRepository) {}

  async summary(
    principal: Principal,
    orgId: string,
    options: { projectId?: string | undefined; since?: number | undefined } = {},
  ): Promise<UsageSummary> {
    assertCan(principal, orgId, 'project:read');
    return this.usage.summary(orgId, {
      ...(options.projectId ? { projectId: options.projectId } : {}),
      ...(options.since !== undefined ? { since: options.since } : {}),
    });
  }
}

export function requireAdmin(principal: Principal, orgId: string): void {
  if (!hasRole(principal, orgId, 'admin')) {
    throw new ForbiddenError('Administrator role required');
  }
}

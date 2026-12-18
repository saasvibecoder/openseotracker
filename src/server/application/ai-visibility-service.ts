import type { Principal } from '@/server/domain/principal';
import { assertCan } from '@/server/domain/authorization';
import { NotFoundError, ValidationError, ConflictError } from '@/server/domain/errors';
import { normalizeDomain } from '@/server/domain/rank-detection';
import {
  aggregateSentiment,
  classifySentiment,
  detectMentions,
  extractCitations,
  nextAiRunAt,
  normalizeBrandName,
  normalizePrompt,
  shareOfVoice,
  AI_VISIBILITY_JOB_TYPE,
} from '@/server/domain/ai-visibility';
import type { JobService } from './job-service';
import type { ProjectService } from './project-service';
import type { AiProviderService } from './ai-provider-service';
import type { AiProviderError } from '@/server/providers/ai/adapters';
import type {
  ProviderUsageRepository,
  NewUsageEvent,
} from '@/server/infrastructure/db/keyword-research-repository';
import type {
  AiVisibilityCompetitorRepository,
  AiVisibilityConfigRepository,
  AiVisibilityCitationRepository,
  AiVisibilityMentionRepository,
  AiVisibilityPromptRepository,
  AiVisibilityResponseRepository,
  AiVisibilityRunRepository,
  AiVisibilityScheduleRepository,
} from '@/server/infrastructure/db/ai-repository';
import type {
  AiVisibilityCompetitor,
  AiVisibilityConfig,
  AiVisibilityPrompt,
  AiVisibilityRun,
} from '@/db/schema';

export const AI_VISIBILITY_FREQUENCY_SECONDS = { daily: 86_400, weekly: 604_800 } as const;
const MAX_PROMPTS_PER_RUN = 50;
const MAX_ENGINES = 4;

export interface AiVisibilityEngineError {
  engine: string;
  code: string;
  message: string;
}

export interface AiVisibilityRunOutcome {
  runId: string;
  status: 'completed' | 'failed';
  responsesTotal: number;
  responsesFailed: number;
  mentionsTotal: number;
  citationsTotal: number;
  tokensIn: number;
  tokensOut: number;
  engineErrors: AiVisibilityEngineError[];
}

/** Schema JSON columns are `unknown` at the type level. */
export function configEngines(config: Pick<AiVisibilityConfig, 'engines'>): string[] {
  return Array.isArray(config.engines) ? (config.engines as string[]) : [];
}

function aiUsageCode(code: string): NewUsageEvent['errorCode'] {
  const allowed: readonly string[] = [
    'AI_UNAUTHORIZED',
    'AI_RATE_LIMITED',
    'AI_TIMEOUT',
    'AI_UNAVAILABLE',
    'AI_BAD_REQUEST',
    'AI_UNKNOWN',
  ];
  return (allowed as readonly string[]).includes(code)
    ? (code as NewUsageEvent['errorCode'])
    : 'AI_UNKNOWN';
}

// --- Configurations -----------------------------------------------------------------

export class AiVisibilityConfigService {
  constructor(
    private readonly configs: AiVisibilityConfigRepository,
    private readonly schedules: AiVisibilityScheduleRepository,
    private readonly projects: ProjectService,
  ) {}

  async create(
    principal: Principal,
    input: {
      orgId: string;
      projectId: string;
      name: string;
      targetBrand: string;
      targetDomain: string;
      engines: string[];
      frequency: 'daily' | 'weekly' | 'manual';
    },
  ): Promise<AiVisibilityConfig> {
    assertCan(principal, input.orgId, 'project:create');
    await this.projects.get(principal, input.orgId, input.projectId);
    const brand = input.targetBrand.trim();
    if (brand.length < 2) throw new ValidationError('Target brand is required');
    const normalized = normalizeDomain(input.targetDomain);
    if (!normalized) throw new ValidationError('A valid target domain is required');
    const engines = [...new Set(input.engines)];
    if (engines.length === 0) throw new ValidationError('At least one engine is required');
    if (engines.length > MAX_ENGINES) {
      throw new ValidationError(`At most ${MAX_ENGINES} engines per configuration`);
    }
    const now = Math.floor(Date.now() / 1000);
    const firstRun = input.frequency === 'manual' ? null : nextAiRunAt(input.frequency, now);
    const config = await this.configs.create({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      projectId: input.projectId,
      userId: principal.userId,
      name: input.name.trim(),
      targetBrand: brand,
      targetDomain: input.targetDomain.trim(),
      normalizedDomain: normalized,
      engines,
      frequency: input.frequency,
      nextRunAt: firstRun,
    });
    if (input.frequency !== 'manual') {
      await this.schedules.upsert({
        id: crypto.randomUUID(),
        configId: config.id,
        frequency: input.frequency,
        status: 'active',
        nextRunAt: firstRun!,
      });
    }
    return config;
  }

  async list(principal: Principal, orgId: string): Promise<AiVisibilityConfig[]> {
    assertCan(principal, orgId, 'project:read');
    return this.configs.listByOrg(orgId);
  }

  async get(principal: Principal, orgId: string, id: string): Promise<AiVisibilityConfig> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(id, orgId);
    if (!config) throw new NotFoundError('AI visibility configuration not found');
    return config;
  }

  async update(
    principal: Principal,
    orgId: string,
    id: string,
    patch: {
      name?: string | undefined;
      targetBrand?: string | undefined;
      targetDomain?: string | undefined;
      engines?: string[] | undefined;
      frequency?: 'daily' | 'weekly' | 'manual' | undefined;
      status?: 'active' | 'paused' | undefined;
    },
  ): Promise<AiVisibilityConfig> {
    assertCan(principal, orgId, 'project:create');
    const existing = await this.configs.findByIdInOrg(id, orgId);
    if (!existing) throw new NotFoundError('AI visibility configuration not found');
    const update: Parameters<AiVisibilityConfigRepository['update']>[2] = {};
    if (patch.name !== undefined) update.name = patch.name.trim();
    if (patch.targetBrand !== undefined) {
      const brand = patch.targetBrand.trim();
      if (brand.length < 2) throw new ValidationError('Target brand is required');
      update.targetBrand = brand;
    }
    if (patch.targetDomain !== undefined) {
      const normalized = normalizeDomain(patch.targetDomain);
      if (!normalized) throw new ValidationError('A valid target domain is required');
      update.targetDomain = patch.targetDomain.trim();
      update.normalizedDomain = normalized;
    }
    if (patch.engines !== undefined) {
      const engines = [...new Set(patch.engines)];
      if (engines.length === 0) throw new ValidationError('At least one engine is required');
      if (engines.length > MAX_ENGINES) {
        throw new ValidationError(`At most ${MAX_ENGINES} engines per configuration`);
      }
      update.engines = engines;
    }
    if (patch.frequency !== undefined) update.frequency = patch.frequency;
    if (patch.status !== undefined) update.status = patch.status;
    if (patch.frequency !== undefined || patch.status !== undefined) {
      const frequency = (update.frequency ?? existing.frequency) as 'daily' | 'weekly' | 'manual';
      const status = update.status ?? existing.status;
      if (frequency === 'manual' || status === 'paused') {
        await this.schedules.update(id, { status: 'paused' });
      } else {
        const now = Math.floor(Date.now() / 1000);
        const next = nextAiRunAt(frequency as 'daily' | 'weekly', now);
        await this.schedules.upsert({
          id: crypto.randomUUID(),
          configId: id,
          frequency: frequency as 'daily' | 'weekly',
          status: 'active',
          nextRunAt: next,
        });
        update.nextRunAt = next;
      }
    }
    const updated = await this.configs.update(id, orgId, update);
    if (!updated) throw new NotFoundError('AI visibility configuration not found');
    return updated;
  }

  async delete(principal: Principal, orgId: string, id: string): Promise<void> {
    assertCan(principal, orgId, 'project:create');
    const deleted = await this.configs.delete(id, orgId);
    if (!deleted) throw new NotFoundError('AI visibility configuration not found');
  }
}

// --- Prompts -------------------------------------------------------------------------

export interface AiPromptAddResult {
  inserted: number;
  skipped: number;
  prompts: AiVisibilityPrompt[];
}

export class AiVisibilityPromptService {
  constructor(
    private readonly configs: AiVisibilityConfigRepository,
    private readonly prompts: AiVisibilityPromptRepository,
  ) {}

  async add(
    principal: Principal,
    orgId: string,
    configId: string,
    inputs: Array<{
      prompt: string;
      category?: AiVisibilityPrompt['category'] | undefined;
    }>,
  ): Promise<AiPromptAddResult> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('AI visibility configuration not found');
    const seen = new Set<string>();
    const rows = await this.prompts.listByConfig(configId);
    for (const row of rows) seen.add(row.normalizedPrompt);
    const toInsert = [];
    const kept: Array<{
      prompt: string;
      normalizedPrompt: string;
      category: AiVisibilityPrompt['category'];
    }> = [];
    let skipped = 0;
    for (const input of inputs) {
      const normalized = normalizePrompt(input.prompt);
      if (normalized.length < 3) {
        skipped += 1;
        continue;
      }
      if (seen.has(normalized)) {
        skipped += 1;
        continue;
      }
      seen.add(normalized);
      const category = input.category ?? 'informational';
      toInsert.push({
        id: crypto.randomUUID(),
        orgId,
        projectId: config.projectId,
        configId,
        prompt: input.prompt.trim(),
        normalizedPrompt: normalized,
        category,
      });
      kept.push({ prompt: input.prompt.trim(), normalizedPrompt: normalized, category });
    }
    if (rows.length + kept.length > MAX_PROMPTS_PER_RUN * 2) {
      throw new ValidationError(`At most ${MAX_PROMPTS_PER_RUN * 2} prompts per configuration`);
    }
    await this.prompts.insertMany(toInsert);
    const list = await this.prompts.listByConfig(configId);
    const insertedNames = new Set(kept.map((entry) => entry.normalizedPrompt));
    return {
      inserted: toInsert.length,
      skipped,
      prompts: list.filter((row) => insertedNames.has(row.normalizedPrompt)),
    };
  }

  async list(principal: Principal, orgId: string, configId: string): Promise<AiVisibilityPrompt[]> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('AI visibility configuration not found');
    return this.prompts.listByConfig(configId);
  }

  async setStatus(
    principal: Principal,
    orgId: string,
    id: string,
    status: 'active' | 'paused',
  ): Promise<void> {
    assertCan(principal, orgId, 'project:create');
    const updated = await this.prompts.setStatus(id, orgId, status);
    if (!updated) throw new NotFoundError('Prompt not found');
  }

  async delete(principal: Principal, orgId: string, id: string): Promise<void> {
    assertCan(principal, orgId, 'project:create');
    const deleted = await this.prompts.delete(id, orgId);
    if (!deleted) throw new NotFoundError('Prompt not found');
  }
}

// --- Competitors ----------------------------------------------------------------------

export class AiVisibilityCompetitorService {
  constructor(
    private readonly configs: AiVisibilityConfigRepository,
    private readonly competitors: AiVisibilityCompetitorRepository,
  ) {}

  async add(
    principal: Principal,
    orgId: string,
    configId: string,
    input: { name: string; domain?: string | null },
  ): Promise<AiVisibilityCompetitor> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('AI visibility configuration not found');
    const name = input.name.trim();
    if (name.length < 2) throw new ValidationError('Competitor name is required');
    const normalized = normalizeBrandName(name);
    if (normalized === normalizeBrandName(config.targetBrand)) {
      throw new ValidationError('The target brand cannot be its own competitor');
    }
    let domain: string | null = null;
    if (input.domain) {
      domain = normalizeDomain(input.domain);
      if (!domain) throw new ValidationError('A valid competitor domain is required');
      if (domain === config.normalizedDomain) {
        throw new ValidationError('The target domain cannot be its own competitor');
      }
    }
    const row = await this.competitors.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      configId,
      name,
      normalizedName: normalized,
      domain,
    });
    if (!row) throw new ConflictError('Competitor already tracked');
    return row;
  }

  async list(
    principal: Principal,
    orgId: string,
    configId: string,
  ): Promise<AiVisibilityCompetitor[]> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('AI visibility configuration not found');
    return this.competitors.listByConfig(configId);
  }

  async delete(principal: Principal, orgId: string, id: string): Promise<void> {
    assertCan(principal, orgId, 'project:create');
    const deleted = await this.competitors.delete(id, orgId);
    if (!deleted) throw new NotFoundError('Competitor not found');
  }
}

// --- Runs -------------------------------------------------------------------------------

export interface AiRunStartResult {
  runId: string;
  jobId: string | null;
  deduplicated: boolean;
}

export class AiVisibilityRunService {
  constructor(
    private readonly configs: AiVisibilityConfigRepository,
    private readonly prompts: AiVisibilityPromptRepository,
    private readonly competitors: AiVisibilityCompetitorRepository,
    private readonly runs: AiVisibilityRunRepository,
    private readonly responses: AiVisibilityResponseRepository,
    private readonly mentions: AiVisibilityMentionRepository,
    private readonly citations: AiVisibilityCitationRepository,
    private readonly usage: ProviderUsageRepository,
    private readonly providerService: AiProviderService,
    private readonly jobs: JobService,
  ) {}

  async start(principal: Principal, orgId: string, configId: string): Promise<AiRunStartResult> {
    assertCan(principal, orgId, 'project:create');
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('AI visibility configuration not found');
    const run = await this.runs.create({
      id: crypto.randomUUID(),
      orgId,
      projectId: config.projectId,
      configId,
      runType: 'manual',
      promptsTotal: 0,
    });
    const { job, deduplicated } = await this.jobs.createJob({
      type: AI_VISIBILITY_JOB_TYPE,
      orgId,
      projectId: config.projectId,
      payload: { configId, runId: run.id },
      idempotencyKey: `ai-visibility:run:${run.id}`,
      maxAttempts: 3,
    });
    await this.jobs.dispatch(job);
    return { runId: run.id, jobId: job.id, deduplicated };
  }

  /**
   * Executes a run: every active prompt × every configured engine, through the
   * org's AI provider registry. Responses/mentions/citations are immutable and
   * dedup-safe (unique indexes); per-engine failures do not fail the run.
   */
  async execute(input: {
    orgId: string;
    projectId: string;
    configId: string;
    runId: string;
    userId: string | null;
  }): Promise<AiVisibilityRunOutcome> {
    const config = await this.configs.findByIdInOrg(input.configId, input.orgId);
    if (!config || config.projectId !== input.projectId) {
      throw new NotFoundError('AI visibility configuration not found');
    }
    const run = await this.runs.findByIdInOrg(input.runId, input.orgId);
    if (!run || run.configId !== config.id) {
      throw new NotFoundError('AI visibility run not found');
    }
    await this.runs.markRunning(run.id);

    const prompts = await this.prompts.listActiveByConfig(config.id);
    if (prompts.length === 0) {
      await this.runs.complete(run.id, {
        responsesTotal: 0,
        responsesFailed: 0,
        mentionsTotal: 0,
        citationsTotal: 0,
        tokensIn: 0,
        tokensOut: 0,
      });
      return {
        runId: run.id,
        status: 'completed',
        responsesTotal: 0,
        responsesFailed: 0,
        mentionsTotal: 0,
        citationsTotal: 0,
        tokensIn: 0,
        tokensOut: 0,
        engineErrors: [],
      };
    }

    const registry = await this.providerService.registryForOrg(input.orgId);
    const engines = configEngines(config).filter((engine) => registry.has(engine as never));
    const competitorRows = await this.competitors.listByConfig(config.id);
    const competitorNames = competitorRows.map((row) => row.name);

    if (engines.length === 0) {
      const message =
        'No AI engines configured: add and enable an AI provider for the organization';
      await this.runs.fail(run.id, message);
      return {
        runId: run.id,
        status: 'failed',
        responsesTotal: 0,
        responsesFailed: 0,
        mentionsTotal: 0,
        citationsTotal: 0,
        tokensIn: 0,
        tokensOut: 0,
        engineErrors: [],
      };
    }

    let responsesTotal = 0;
    let responsesFailed = 0;
    let mentionsTotal = 0;
    let citationsTotal = 0;
    let tokensIn = 0;
    let tokensOut = 0;
    const engineErrors: AiVisibilityEngineError[] = [];

    for (const prompt of prompts.slice(0, MAX_PROMPTS_PER_RUN)) {
      for (const engineId of engines) {
        const provider = registry.get(engineId as never)!;
        try {
          const result = await provider.complete({
            system:
              'You are a helpful assistant. Answer the user question naturally, mentioning ' +
              'relevant brands, products and sources (as URLs) where appropriate.',
            messages: [{ role: 'user', content: prompt.prompt }],
          });
          const stored = await this.responses.create({
            id: crypto.randomUUID(),
            orgId: input.orgId,
            projectId: input.projectId,
            runId: run.id,
            promptId: prompt.id,
            engine: engineId,
            model: result.model,
            responseText: result.text,
            tokensIn: result.tokensIn,
            tokensOut: result.tokensOut,
            latencyMs: result.latencyMs,
            status: 'success',
            errorCode: null,
          });
          if (!stored) {
            responsesTotal += 1;
            continue;
          }
          responsesTotal += 1;
          tokensIn += result.tokensIn ?? 0;
          tokensOut += result.tokensOut ?? 0;

          const detected = detectMentions(result.text, config.targetBrand, competitorNames);
          const mentionRows = detected.map((mention) => ({
            id: crypto.randomUUID(),
            orgId: input.orgId,
            projectId: input.projectId,
            runId: run.id,
            responseId: stored.id,
            engine: engineId,
            mentionType: mention.mentionType,
            name: mention.name,
            sentiment: classifySentiment(result.text, mention.name),
          }));
          const insertedMentions = await this.mentions.createMany(mentionRows);
          mentionsTotal += insertedMentions;

          const citationRows = extractCitations(result.text, config.normalizedDomain).map(
            (citation) => ({
              id: crypto.randomUUID(),
              orgId: input.orgId,
              projectId: input.projectId,
              runId: run.id,
              responseId: stored.id,
              engine: engineId,
              url: citation.url,
              normalizedDomain: citation.normalizedDomain,
              isTargetDomain: citation.isTargetDomain,
            }),
          );
          const insertedCitations = await this.citations.createMany(citationRows);
          citationsTotal += insertedCitations;

          await this.recordUsage(input, engineId, provider.id, result, 'success', null);
        } catch (error) {
          const aiError = error as AiProviderError;
          const code = aiError.code ?? 'AI_UNKNOWN';
          responsesFailed += 1;
          engineErrors.push({
            engine: engineId,
            code,
            message: (aiError.message ?? 'AI call failed').slice(0, 300),
          });
          await this.responses
            .create({
              id: crypto.randomUUID(),
              orgId: input.orgId,
              projectId: input.projectId,
              runId: run.id,
              promptId: prompt.id,
              engine: engineId,
              model: null,
              responseText: '',
              tokensIn: null,
              tokensOut: null,
              latencyMs: null,
              status: 'error',
              errorCode: code,
            })
            .catch(() => undefined);
          await this.usage
            .create({
              orgId: input.orgId,
              projectId: input.projectId,
              userId: input.userId,
              provider: engineId,
              endpoint: 'ai_complete',
              requestId: null,
              operationType: 'ai_visibility',
              requestedCount: null,
              returnedCount: null,
              providerCost: null,
              currency: null,
              durationMs: null,
              status: 'error',
              errorCode: aiUsageCode(code),
            })
            .catch(() => undefined);
        }
      }
    }

    await this.runs.complete(run.id, {
      responsesTotal,
      responsesFailed,
      mentionsTotal,
      citationsTotal,
      tokensIn,
      tokensOut,
    });
    return {
      runId: run.id,
      status: 'completed',
      responsesTotal,
      responsesFailed,
      mentionsTotal,
      citationsTotal,
      tokensIn,
      tokensOut,
      engineErrors,
    };
  }

  private async recordUsage(
    input: { orgId: string; projectId: string; userId: string | null },
    engineId: string,
    _providerId: string,
    result: { tokensIn: number | null; tokensOut: number | null; latencyMs: number },
    status: 'success' | 'error',
    errorCode: string | null,
  ): Promise<void> {
    await this.usage.create({
      orgId: input.orgId,
      projectId: input.projectId,
      userId: input.userId,
      provider: engineId,
      endpoint: 'ai_complete',
      requestId: null,
      operationType: 'ai_visibility',
      requestedCount: result.tokensIn,
      returnedCount: result.tokensOut,
      providerCost: null,
      currency: null,
      durationMs: result.latencyMs,
      status,
      errorCode: errorCode ? aiUsageCode(errorCode) : null,
    });
  }

  async getRun(
    principal: Principal,
    orgId: string,
    runId: string,
  ): Promise<{
    run: AiVisibilityRun;
    responses: Awaited<ReturnType<AiVisibilityResponseRepository['listByRun']>>;
    mentions: Awaited<ReturnType<AiVisibilityMentionRepository['listByRun']>>;
    citations: Awaited<ReturnType<AiVisibilityCitationRepository['listByRun']>>;
  }> {
    assertCan(principal, orgId, 'project:read');
    const run = await this.runs.findByIdInOrg(runId, orgId);
    if (!run) throw new NotFoundError('AI visibility run not found');
    const [responses, mentions, citationRows] = await Promise.all([
      this.responses.listByRun(runId),
      this.mentions.listByRun(runId),
      this.citations.listByRun(runId),
    ]);
    return { run, responses, mentions, citations: citationRows };
  }

  async listRuns(
    principal: Principal,
    orgId: string,
    configId: string,
  ): Promise<AiVisibilityRun[]> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('AI visibility configuration not found');
    return this.runs.listByConfig(configId);
  }
}

// --- Analytics -----------------------------------------------------------------------

export interface AiVisibilityOverview {
  configId: string;
  latestRunId: string | null;
  latestRunAt: number | null;
  runsTotal: number;
  responsesTotal: number;
  brandMentions: number;
  competitorMentions: Array<{ name: string; mentions: number }>;
  shareOfVoice: ReturnType<typeof shareOfVoice>;
  sentiment: ReturnType<typeof aggregateSentiment>;
  citationsTotal: number;
  targetDomainCitations: number;
  topCitedDomains: Array<{ domain: string; count: number }>;
  engineComparison: Array<{
    engine: string;
    responses: number;
    brandMentions: number;
    citations: number;
  }>;
  promptCoverage: {
    promptsTotal: number;
    promptsMentioned: number;
  };
}

export class AiVisibilityAnalyticsService {
  constructor(
    private readonly configs: AiVisibilityConfigRepository,
    private readonly prompts: AiVisibilityPromptRepository,
    private readonly competitors: AiVisibilityCompetitorRepository,
    private readonly runs: AiVisibilityRunRepository,
    private readonly responses: AiVisibilityResponseRepository,
    private readonly mentions: AiVisibilityMentionRepository,
    private readonly citations: AiVisibilityCitationRepository,
  ) {}

  async overview(
    principal: Principal,
    orgId: string,
    configId: string,
  ): Promise<AiVisibilityOverview> {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('AI visibility configuration not found');

    const runRows = await this.runs.listByConfig(configId, 100);
    const completed = runRows.filter((run) => run.status === 'completed');
    const latest = completed[0] ?? null;
    const promptsTotal = (await this.prompts.listByConfig(configId)).length;
    const competitorRows = await this.competitors.listByConfig(configId);

    if (!latest) {
      return {
        configId,
        latestRunId: null,
        latestRunAt: null,
        runsTotal: runRows.length,
        responsesTotal: 0,
        brandMentions: 0,
        competitorMentions: competitorRows.map((row) => ({ name: row.name, mentions: 0 })),
        shareOfVoice: shareOfVoice({
          brandMentions: 0,
          competitorMentions: competitorRows.map((row) => ({ name: row.name, mentions: 0 })),
        }),
        sentiment: { positive: 0, neutral: 0, negative: 0 },
        citationsTotal: 0,
        targetDomainCitations: 0,
        topCitedDomains: [],
        engineComparison: configEngines(config).map((engine) => ({
          engine,
          responses: 0,
          brandMentions: 0,
          citations: 0,
        })),
        promptCoverage: { promptsTotal, promptsMentioned: 0 },
      };
    }

    const [runResponses, runMentions, runCitations] = await Promise.all([
      this.responses.listByRun(latest.id),
      this.mentions.listByRun(latest.id),
      this.citations.listByRun(latest.id),
    ]);

    const brandMentions = runMentions.filter((mention) => mention.mentionType === 'brand').length;
    const competitorMentions = competitorRows.map((competitor) => ({
      name: competitor.name,
      mentions: runMentions.filter(
        (mention) =>
          mention.mentionType === 'competitor' &&
          normalizeBrandName(mention.name) === competitor.normalizedName,
      ).length,
    }));

    const domainCounts = new Map<string, number>();
    for (const citation of runCitations) {
      domainCounts.set(
        citation.normalizedDomain,
        (domainCounts.get(citation.normalizedDomain) ?? 0) + 1,
      );
    }
    const topCitedDomains = [...domainCounts.entries()]
      .map(([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const successPromptIds = new Set(
      runResponses
        .filter((response) => response.status === 'success')
        .map((response) => response.promptId),
    );
    const mentionedPromptIds = new Set(
      runMentions
        .filter((mention) => mention.mentionType === 'brand')
        .map(
          (mention) =>
            runResponses.find((response) => response.id === mention.responseId)?.promptId,
        )
        .filter((promptId): promptId is string => Boolean(promptId)),
    );
    void successPromptIds;

    return {
      configId,
      latestRunId: latest.id,
      latestRunAt: latest.completedAt ?? latest.createdAt,
      runsTotal: runRows.length,
      responsesTotal: latest.responsesTotal,
      brandMentions,
      competitorMentions,
      shareOfVoice: shareOfVoice({ brandMentions, competitorMentions }),
      sentiment: aggregateSentiment(
        runMentions
          .filter((mention) => mention.mentionType === 'brand')
          .map((mention) => mention.sentiment),
      ),
      citationsTotal: runCitations.length,
      targetDomainCitations: runCitations.filter((citation) => citation.isTargetDomain).length,
      topCitedDomains,
      engineComparison: configEngines(config).map((engine) => {
        const engineResponses = runResponses.filter((response) => response.engine === engine);
        const engineResponseIds = new Set(engineResponses.map((response) => response.id));
        return {
          engine,
          responses: engineResponses.filter((response) => response.status === 'success').length,
          brandMentions: runMentions.filter(
            (mention) => mention.engine === engine && mention.mentionType === 'brand',
          ).length,
          citations: runCitations.filter((citation) => engineResponseIds.has(citation.responseId))
            .length,
        };
      }),
      promptCoverage: {
        promptsTotal,
        promptsMentioned: mentionedPromptIds.size,
      },
    };
  }

  async history(
    principal: Principal,
    orgId: string,
    configId: string,
  ): Promise<
    Array<{
      runId: string;
      completedAt: number | null;
      runType: AiVisibilityRun['runType'];
      responsesTotal: number;
      responsesFailed: number;
      brandMentions: number;
      competitorMentions: number;
      citations: number;
      targetCitations: number;
      sentiment: ReturnType<typeof aggregateSentiment>;
    }>
  > {
    assertCan(principal, orgId, 'project:read');
    const config = await this.configs.findByIdInOrg(configId, orgId);
    if (!config) throw new NotFoundError('AI visibility configuration not found');
    const runRows = (await this.runs.listByConfig(configId, 100)).filter(
      (run) => run.status === 'completed',
    );
    const history = [];
    for (const run of runRows) {
      const [runMentions, runCitations] = await Promise.all([
        this.mentions.listByRun(run.id),
        this.citations.listByRun(run.id),
      ]);
      const brandMentions = runMentions.filter((mention) => mention.mentionType === 'brand').length;
      history.push({
        runId: run.id,
        completedAt: run.completedAt,
        runType: run.runType,
        responsesTotal: run.responsesTotal,
        responsesFailed: run.responsesFailed,
        brandMentions,
        competitorMentions: runMentions.filter((mention) => mention.mentionType === 'competitor')
          .length,
        citations: runCitations.length,
        targetCitations: runCitations.filter((citation) => citation.isTargetDomain).length,
        sentiment: aggregateSentiment(
          runMentions
            .filter((mention) => mention.mentionType === 'brand')
            .map((mention) => mention.sentiment),
        ),
      });
    }
    return history;
  }
}

// --- Scheduling ------------------------------------------------------------------------

export interface AiDispatchResult {
  dispatched: number;
  configs: number;
}

export class AiVisibilitySchedulingService {
  constructor(
    private readonly configs: AiVisibilityConfigRepository,
    private readonly prompts: AiVisibilityPromptRepository,
    private readonly schedules: AiVisibilityScheduleRepository,
    private readonly runs: AiVisibilityRunRepository,
    private readonly jobs: JobService,
  ) {}

  /** Cron entry: dispatch one job per due active config, then advance it. */
  async dispatchDue(now: number): Promise<AiDispatchResult> {
    const due = await this.schedules.listDue(now);
    let dispatched = 0;
    let configCount = 0;
    for (const schedule of due) {
      const configRow = await this.configs.findById(schedule.configId);
      if (!configRow || configRow.status !== 'active') {
        await this.schedules.update(schedule.configId, { status: 'paused' });
        continue;
      }
      const activePrompts = await this.prompts.listActiveByConfig(configRow.id);
      if (activePrompts.length === 0) {
        const next = nextAiRunAt(schedule.frequency as 'daily' | 'weekly', now);
        await this.schedules.markRun(schedule.id, next);
        continue;
      }
      const scheduledFor = schedule.nextRunAt;
      const run = await this.runs.create({
        id: crypto.randomUUID(),
        orgId: configRow.orgId,
        projectId: configRow.projectId,
        configId: configRow.id,
        runType: 'scheduled',
        promptsTotal: activePrompts.length,
      });
      const { job, deduplicated } = await this.jobs.createJob({
        type: AI_VISIBILITY_JOB_TYPE,
        orgId: configRow.orgId,
        projectId: configRow.projectId,
        payload: { configId: configRow.id, runId: run.id },
        idempotencyKey: `ai-visibility:scheduled:${configRow.id}:${scheduledFor}`,
        maxAttempts: 3,
      });
      if (!deduplicated) {
        await this.jobs.dispatch(job);
        dispatched += 1;
      }
      configCount += 1;
      const next = nextAiRunAt(schedule.frequency as 'daily' | 'weekly', scheduledFor);
      await this.schedules.markRun(schedule.id, next);
      await this.configs.update(configRow.id, configRow.orgId, { nextRunAt: next });
    }
    return { dispatched, configs: configCount };
  }
}

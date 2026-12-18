import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import { nowSeconds } from '@/db/clock';
import {
  aiConversations,
  aiMessages,
  aiProviderConfigs,
  aiVisibilityCitations,
  aiVisibilityCompetitors,
  aiVisibilityConfigs,
  aiVisibilityMentions,
  aiVisibilityPrompts,
  aiVisibilityResponses,
  aiVisibilityRuns,
  aiVisibilitySchedules,
  mcpApiKeys,
  type AiConversation,
  type AiMessage,
  type AiProviderConfig,
  type AiVisibilityCitation,
  type AiVisibilityCompetitor,
  type AiVisibilityConfig,
  type AiVisibilityMention,
  type AiVisibilityPrompt,
  type AiVisibilityResponse,
  type AiVisibilityRun,
  type AiVisibilitySchedule,
  type McpApiKey,
} from '@/db/schema';

// --- AI provider configuration -------------------------------------------------

export interface NewAiProviderConfig {
  id: string;
  orgId: string;
  provider: AiProviderConfig['provider'];
  label: string;
  encryptedApiKey: string;
  keyPreview: string;
  baseUrl: string | null;
  defaultModel: string | null;
  createdBy: string;
}

export class AiProviderConfigRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewAiProviderConfig): Promise<AiProviderConfig> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(aiProviderConfigs)
      .values({ ...input, enabled: true, createdAt: now, updatedAt: now })
      .returning();
    return row!;
  }

  async findByIdInOrg(id: string, orgId: string): Promise<AiProviderConfig | null> {
    const [row] = await this.db
      .select()
      .from(aiProviderConfigs)
      .where(and(eq(aiProviderConfigs.id, id), eq(aiProviderConfigs.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByOrg(orgId: string): Promise<AiProviderConfig[]> {
    return this.db
      .select()
      .from(aiProviderConfigs)
      .where(eq(aiProviderConfigs.orgId, orgId))
      .orderBy(desc(aiProviderConfigs.createdAt));
  }

  async listEnabledByOrg(orgId: string): Promise<AiProviderConfig[]> {
    return this.db
      .select()
      .from(aiProviderConfigs)
      .where(and(eq(aiProviderConfigs.orgId, orgId), eq(aiProviderConfigs.enabled, true)));
  }

  async update(
    id: string,
    orgId: string,
    patch: Partial<
      Pick<
        AiProviderConfig,
        | 'label'
        | 'encryptedApiKey'
        | 'keyPreview'
        | 'baseUrl'
        | 'defaultModel'
        | 'enabled'
        | 'lastTestedAt'
        | 'lastTestStatus'
        | 'lastTestError'
      >
    >,
  ): Promise<AiProviderConfig | null> {
    const [row] = await this.db
      .update(aiProviderConfigs)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(aiProviderConfigs.id, id), eq(aiProviderConfigs.orgId, orgId)))
      .returning();
    return row ?? null;
  }

  async delete(id: string, orgId: string): Promise<boolean> {
    const rows = await this.db
      .delete(aiProviderConfigs)
      .where(and(eq(aiProviderConfigs.id, id), eq(aiProviderConfigs.orgId, orgId)))
      .returning({ id: aiProviderConfigs.id });
    return rows.length > 0;
  }
}

// --- Visibility configurations --------------------------------------------------

export interface NewAiVisibilityConfig {
  id: string;
  orgId: string;
  projectId: string;
  userId: string;
  name: string;
  targetBrand: string;
  targetDomain: string;
  normalizedDomain: string;
  engines: string[];
  frequency: AiVisibilityConfig['frequency'];
  nextRunAt: number | null;
}

export class AiVisibilityConfigRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewAiVisibilityConfig): Promise<AiVisibilityConfig> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(aiVisibilityConfigs)
      .values({
        ...input,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return row!;
  }

  /** Primary-key lookup used by the scheduler (ID originates in D1). */
  async findById(id: string): Promise<AiVisibilityConfig | null> {
    const [row] = await this.db
      .select()
      .from(aiVisibilityConfigs)
      .where(eq(aiVisibilityConfigs.id, id))
      .limit(1);
    return row ?? null;
  }

  async findByIdInOrg(id: string, orgId: string): Promise<AiVisibilityConfig | null> {
    const [row] = await this.db
      .select()
      .from(aiVisibilityConfigs)
      .where(and(eq(aiVisibilityConfigs.id, id), eq(aiVisibilityConfigs.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByOrg(orgId: string): Promise<AiVisibilityConfig[]> {
    return this.db
      .select()
      .from(aiVisibilityConfigs)
      .where(eq(aiVisibilityConfigs.orgId, orgId))
      .orderBy(desc(aiVisibilityConfigs.createdAt));
  }

  async update(
    id: string,
    orgId: string,
    patch: Partial<
      Pick<
        AiVisibilityConfig,
        | 'name'
        | 'targetBrand'
        | 'targetDomain'
        | 'normalizedDomain'
        | 'engines'
        | 'frequency'
        | 'status'
        | 'nextRunAt'
      >
    >,
  ): Promise<AiVisibilityConfig | null> {
    const [row] = await this.db
      .update(aiVisibilityConfigs)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(and(eq(aiVisibilityConfigs.id, id), eq(aiVisibilityConfigs.orgId, orgId)))
      .returning();
    return row ?? null;
  }

  async delete(id: string, orgId: string): Promise<boolean> {
    const rows = await this.db
      .delete(aiVisibilityConfigs)
      .where(and(eq(aiVisibilityConfigs.id, id), eq(aiVisibilityConfigs.orgId, orgId)))
      .returning({ id: aiVisibilityConfigs.id });
    return rows.length > 0;
  }

  async listDue(now: number): Promise<AiVisibilityConfig[]> {
    return this.db
      .select()
      .from(aiVisibilityConfigs)
      .where(
        and(
          eq(aiVisibilityConfigs.status, 'active'),
          sql`${aiVisibilityConfigs.nextRunAt} IS NOT NULL AND ${aiVisibilityConfigs.nextRunAt} <= ${now}`,
        ),
      );
  }
}

// --- Prompts ---------------------------------------------------------------------

export interface NewAiVisibilityPrompt {
  id: string;
  orgId: string;
  projectId: string;
  configId: string;
  prompt: string;
  normalizedPrompt: string;
  category: AiVisibilityPrompt['category'];
}

export class AiVisibilityPromptRepository {
  constructor(private readonly db: Database) {}

  /** Returns the number of rows actually inserted (duplicates skipped). */
  async insertMany(inputs: NewAiVisibilityPrompt[]): Promise<number> {
    if (inputs.length === 0) return 0;
    const now = nowSeconds();
    const rows = await this.db
      .insert(aiVisibilityPrompts)
      .values(
        inputs.map((input) => ({
          ...input,
          status: 'active' as const,
          createdAt: now,
          updatedAt: now,
        })),
      )
      .onConflictDoNothing()
      .returning({ id: aiVisibilityPrompts.id });
    return rows.length;
  }

  async findExistingNormalized(configId: string, normalized: string[]): Promise<Set<string>> {
    if (normalized.length === 0) return new Set();
    const rows = await this.db
      .select({ normalizedPrompt: aiVisibilityPrompts.normalizedPrompt })
      .from(aiVisibilityPrompts)
      .where(
        and(
          eq(aiVisibilityPrompts.configId, configId),
          inArray(aiVisibilityPrompts.normalizedPrompt, normalized),
        ),
      );
    return new Set(rows.map((row) => row.normalizedPrompt));
  }

  async findByIdInOrg(id: string, orgId: string): Promise<AiVisibilityPrompt | null> {
    const [row] = await this.db
      .select()
      .from(aiVisibilityPrompts)
      .where(and(eq(aiVisibilityPrompts.id, id), eq(aiVisibilityPrompts.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByConfig(configId: string): Promise<AiVisibilityPrompt[]> {
    return this.db
      .select()
      .from(aiVisibilityPrompts)
      .where(eq(aiVisibilityPrompts.configId, configId))
      .orderBy(desc(aiVisibilityPrompts.createdAt));
  }

  async listActiveByConfig(configId: string): Promise<AiVisibilityPrompt[]> {
    return this.db
      .select()
      .from(aiVisibilityPrompts)
      .where(
        and(eq(aiVisibilityPrompts.configId, configId), eq(aiVisibilityPrompts.status, 'active')),
      );
  }

  async setStatus(id: string, orgId: string, status: 'active' | 'paused'): Promise<boolean> {
    const rows = await this.db
      .update(aiVisibilityPrompts)
      .set({ status, updatedAt: nowSeconds() })
      .where(and(eq(aiVisibilityPrompts.id, id), eq(aiVisibilityPrompts.orgId, orgId)))
      .returning({ id: aiVisibilityPrompts.id });
    return rows.length > 0;
  }

  async delete(id: string, orgId: string): Promise<boolean> {
    const rows = await this.db
      .delete(aiVisibilityPrompts)
      .where(and(eq(aiVisibilityPrompts.id, id), eq(aiVisibilityPrompts.orgId, orgId)))
      .returning({ id: aiVisibilityPrompts.id });
    return rows.length > 0;
  }
}

// --- Runs -------------------------------------------------------------------------

export interface NewAiVisibilityRun {
  id: string;
  orgId: string;
  projectId: string;
  configId: string;
  runType: AiVisibilityRun['runType'];
  promptsTotal: number;
}

export class AiVisibilityRunRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewAiVisibilityRun): Promise<AiVisibilityRun> {
    const [row] = await this.db
      .insert(aiVisibilityRuns)
      .values({ ...input, status: 'pending', createdAt: nowSeconds() })
      .returning();
    return row!;
  }

  async markRunning(id: string): Promise<void> {
    await this.db
      .update(aiVisibilityRuns)
      .set({ status: 'running', startedAt: nowSeconds() })
      .where(eq(aiVisibilityRuns.id, id));
  }

  async complete(
    id: string,
    totals: {
      responsesTotal: number;
      responsesFailed: number;
      mentionsTotal: number;
      citationsTotal: number;
      tokensIn: number;
      tokensOut: number;
    },
  ): Promise<void> {
    await this.db
      .update(aiVisibilityRuns)
      .set({ ...totals, status: 'completed', completedAt: nowSeconds() })
      .where(eq(aiVisibilityRuns.id, id));
  }

  async fail(id: string, errorMessage: string): Promise<void> {
    await this.db
      .update(aiVisibilityRuns)
      .set({ status: 'failed', errorMessage, completedAt: nowSeconds() })
      .where(eq(aiVisibilityRuns.id, id));
  }

  async findByIdInOrg(id: string, orgId: string): Promise<AiVisibilityRun | null> {
    const [row] = await this.db
      .select()
      .from(aiVisibilityRuns)
      .where(and(eq(aiVisibilityRuns.id, id), eq(aiVisibilityRuns.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByConfig(configId: string, limit = 50): Promise<AiVisibilityRun[]> {
    return this.db
      .select()
      .from(aiVisibilityRuns)
      .where(eq(aiVisibilityRuns.configId, configId))
      .orderBy(desc(aiVisibilityRuns.createdAt))
      .limit(limit);
  }

  async listCompletedByOrg(
    orgId: string,
    projectId: string,
    limit = 100,
  ): Promise<AiVisibilityRun[]> {
    return this.db
      .select()
      .from(aiVisibilityRuns)
      .where(
        and(
          eq(aiVisibilityRuns.orgId, orgId),
          eq(aiVisibilityRuns.projectId, projectId),
          eq(aiVisibilityRuns.status, 'completed'),
        ),
      )
      .orderBy(desc(aiVisibilityRuns.createdAt))
      .limit(limit);
  }
}

// --- Responses / mentions / citations ----------------------------------------------

export interface NewAiVisibilityResponse {
  id: string;
  orgId: string;
  projectId: string;
  runId: string;
  promptId: string;
  engine: string;
  model: string | null;
  responseText: string;
  tokensIn: number | null;
  tokensOut: number | null;
  latencyMs: number | null;
  status: 'success' | 'error';
  errorCode: string | null;
}

export interface NewAiVisibilityMention {
  id: string;
  orgId: string;
  projectId: string;
  runId: string;
  responseId: string;
  engine: string;
  mentionType: AiVisibilityMention['mentionType'];
  name: string;
  sentiment: AiVisibilityMention['sentiment'];
}

export interface NewAiVisibilityCitation {
  id: string;
  orgId: string;
  projectId: string;
  runId: string;
  responseId: string;
  engine: string;
  url: string;
  normalizedDomain: string;
  isTargetDomain: boolean;
}

export class AiVisibilityResponseRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewAiVisibilityResponse): Promise<AiVisibilityResponse | null> {
    const [row] = await this.db
      .insert(aiVisibilityResponses)
      .values({ ...input, createdAt: nowSeconds() })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async listByRun(runId: string): Promise<AiVisibilityResponse[]> {
    return this.db
      .select()
      .from(aiVisibilityResponses)
      .where(eq(aiVisibilityResponses.runId, runId))
      .orderBy(desc(aiVisibilityResponses.createdAt));
  }

  async listByConfigs(configIds: string[], since: number): Promise<AiVisibilityResponse[]> {
    if (configIds.length === 0) return [];
    const runRows = await this.db
      .select({ id: aiVisibilityRuns.id })
      .from(aiVisibilityRuns)
      .where(
        and(inArray(aiVisibilityRuns.configId, configIds), gte(aiVisibilityRuns.createdAt, since)),
      );
    if (runRows.length === 0) return [];
    return this.db
      .select()
      .from(aiVisibilityResponses)
      .where(
        and(
          inArray(
            aiVisibilityResponses.runId,
            runRows.map((row) => row.id),
          ),
          eq(aiVisibilityResponses.status, 'success'),
        ),
      );
  }
}

export class AiVisibilityMentionRepository {
  constructor(private readonly db: Database) {}

  async createMany(inputs: NewAiVisibilityMention[]): Promise<number> {
    if (inputs.length === 0) return 0;
    const rows = await this.db
      .insert(aiVisibilityMentions)
      .values(inputs.map((input) => ({ ...input, createdAt: nowSeconds() })))
      .onConflictDoNothing()
      .returning({ id: aiVisibilityMentions.id });
    return rows.length;
  }

  async listByRun(runId: string): Promise<AiVisibilityMention[]> {
    return this.db.select().from(aiVisibilityMentions).where(eq(aiVisibilityMentions.runId, runId));
  }

  async listByConfigs(configIds: string[], since: number): Promise<AiVisibilityMention[]> {
    if (configIds.length === 0) return [];
    const runRows = await this.db
      .select({ id: aiVisibilityRuns.id })
      .from(aiVisibilityRuns)
      .where(
        and(inArray(aiVisibilityRuns.configId, configIds), gte(aiVisibilityRuns.createdAt, since)),
      );
    if (runRows.length === 0) return [];
    return this.db
      .select()
      .from(aiVisibilityMentions)
      .where(
        inArray(
          aiVisibilityMentions.runId,
          runRows.map((row) => row.id),
        ),
      );
  }
}

export class AiVisibilityCitationRepository {
  constructor(private readonly db: Database) {}

  async createMany(inputs: NewAiVisibilityCitation[]): Promise<number> {
    if (inputs.length === 0) return 0;
    const rows = await this.db
      .insert(aiVisibilityCitations)
      .values(inputs.map((input) => ({ ...input, createdAt: nowSeconds() })))
      .onConflictDoNothing()
      .returning({ id: aiVisibilityCitations.id });
    return rows.length;
  }

  async listByRun(runId: string): Promise<AiVisibilityCitation[]> {
    return this.db
      .select()
      .from(aiVisibilityCitations)
      .where(eq(aiVisibilityCitations.runId, runId));
  }
}

// --- Competitors -------------------------------------------------------------------

export interface NewAiVisibilityCompetitor {
  id: string;
  orgId: string;
  projectId: string;
  configId: string;
  name: string;
  normalizedName: string;
  domain: string | null;
}

export class AiVisibilityCompetitorRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewAiVisibilityCompetitor): Promise<AiVisibilityCompetitor | null> {
    const [row] = await this.db
      .insert(aiVisibilityCompetitors)
      .values({ ...input, createdAt: nowSeconds() })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async findByIdInOrg(id: string, orgId: string): Promise<AiVisibilityCompetitor | null> {
    const [row] = await this.db
      .select()
      .from(aiVisibilityCompetitors)
      .where(and(eq(aiVisibilityCompetitors.id, id), eq(aiVisibilityCompetitors.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByConfig(configId: string): Promise<AiVisibilityCompetitor[]> {
    return this.db
      .select()
      .from(aiVisibilityCompetitors)
      .where(eq(aiVisibilityCompetitors.configId, configId))
      .orderBy(desc(aiVisibilityCompetitors.createdAt));
  }

  async delete(id: string, orgId: string): Promise<boolean> {
    const rows = await this.db
      .delete(aiVisibilityCompetitors)
      .where(and(eq(aiVisibilityCompetitors.id, id), eq(aiVisibilityCompetitors.orgId, orgId)))
      .returning({ id: aiVisibilityCompetitors.id });
    return rows.length > 0;
  }
}

// --- Schedules ----------------------------------------------------------------------

export interface NewAiVisibilitySchedule {
  id: string;
  configId: string;
  frequency: AiVisibilitySchedule['frequency'];
  status: AiVisibilitySchedule['status'];
  nextRunAt: number;
}

export class AiVisibilityScheduleRepository {
  constructor(private readonly db: Database) {}

  async upsert(input: NewAiVisibilitySchedule): Promise<void> {
    await this.db
      .insert(aiVisibilitySchedules)
      .values({ ...input, updatedAt: nowSeconds() })
      .onConflictDoUpdate({
        target: aiVisibilitySchedules.configId,
        set: {
          frequency: input.frequency,
          status: input.status,
          nextRunAt: input.nextRunAt,
          updatedAt: nowSeconds(),
        },
      });
  }

  async findByConfigId(configId: string): Promise<AiVisibilitySchedule | null> {
    const [row] = await this.db
      .select()
      .from(aiVisibilitySchedules)
      .where(eq(aiVisibilitySchedules.configId, configId))
      .limit(1);
    return row ?? null;
  }

  async update(
    configId: string,
    patch: Partial<Pick<AiVisibilitySchedule, 'frequency' | 'status' | 'nextRunAt'>>,
  ): Promise<void> {
    await this.db
      .update(aiVisibilitySchedules)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(eq(aiVisibilitySchedules.configId, configId));
  }

  async markRun(id: string, nextRunAt: number): Promise<void> {
    await this.db
      .update(aiVisibilitySchedules)
      .set({ lastRunAt: nowSeconds(), nextRunAt, updatedAt: nowSeconds() })
      .where(eq(aiVisibilitySchedules.id, id));
  }

  async listDue(now: number): Promise<AiVisibilitySchedule[]> {
    return this.db
      .select()
      .from(aiVisibilitySchedules)
      .where(
        and(
          eq(aiVisibilitySchedules.status, 'active'),
          sql`${aiVisibilitySchedules.nextRunAt} <= ${now}`,
        ),
      );
  }
}

// --- Assistant conversations --------------------------------------------------------

export interface NewAiConversation {
  id: string;
  orgId: string;
  projectId: string | null;
  userId: string;
  title: string;
}

export class AiConversationRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewAiConversation): Promise<AiConversation> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(aiConversations)
      .values({ ...input, status: 'active', createdAt: now, updatedAt: now })
      .returning();
    return row!;
  }

  async findById(id: string, orgId: string): Promise<AiConversation | null> {
    const [row] = await this.db
      .select()
      .from(aiConversations)
      .where(and(eq(aiConversations.id, id), eq(aiConversations.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByOrgUser(orgId: string, userId: string, limit = 50): Promise<AiConversation[]> {
    return this.db
      .select()
      .from(aiConversations)
      .where(and(eq(aiConversations.orgId, orgId), eq(aiConversations.userId, userId)))
      .orderBy(desc(aiConversations.updatedAt))
      .limit(limit);
  }

  async touch(id: string): Promise<void> {
    await this.db
      .update(aiConversations)
      .set({ updatedAt: nowSeconds() })
      .where(eq(aiConversations.id, id));
  }

  async archive(id: string, orgId: string): Promise<boolean> {
    const rows = await this.db
      .update(aiConversations)
      .set({ status: 'archived', updatedAt: nowSeconds() })
      .where(and(eq(aiConversations.id, id), eq(aiConversations.orgId, orgId)))
      .returning({ id: aiConversations.id });
    return rows.length > 0;
  }
}

export interface NewAiMessage {
  id: string;
  orgId: string;
  conversationId: string;
  role: AiMessage['role'];
  content: string;
  toolName: string | null;
  toolArgs: Record<string, unknown> | null;
  tokensIn: number | null;
  tokensOut: number | null;
}

export class AiMessageRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewAiMessage): Promise<AiMessage> {
    const [row] = await this.db
      .insert(aiMessages)
      .values({ ...input, createdAt: nowSeconds() })
      .returning();
    return row!;
  }

  async listByConversation(conversationId: string, limit = 200): Promise<AiMessage[]> {
    return this.db
      .select()
      .from(aiMessages)
      .where(eq(aiMessages.conversationId, conversationId))
      .orderBy(aiMessages.createdAt)
      .limit(limit);
  }
}

// --- MCP API keys ---------------------------------------------------------------------

export interface NewMcpApiKey {
  id: string;
  orgId: string;
  projectId: string | null;
  userId: string;
  name: string;
  tokenHash: string;
  tokenPreview: string;
}

export class McpApiKeyRepository {
  constructor(private readonly db: Database) {}

  async create(input: NewMcpApiKey): Promise<McpApiKey> {
    const [row] = await this.db
      .insert(mcpApiKeys)
      .values({ ...input, createdAt: nowSeconds() })
      .returning();
    return row!;
  }

  async findActiveByTokenHash(tokenHash: string): Promise<McpApiKey | null> {
    const [row] = await this.db
      .select()
      .from(mcpApiKeys)
      .where(and(eq(mcpApiKeys.tokenHash, tokenHash), isNull(mcpApiKeys.revokedAt)))
      .limit(1);
    return row ?? null;
  }

  async findByIdInOrg(id: string, orgId: string): Promise<McpApiKey | null> {
    const [row] = await this.db
      .select()
      .from(mcpApiKeys)
      .where(and(eq(mcpApiKeys.id, id), eq(mcpApiKeys.orgId, orgId)))
      .limit(1);
    return row ?? null;
  }

  async listByOrg(orgId: string): Promise<McpApiKey[]> {
    return this.db
      .select()
      .from(mcpApiKeys)
      .where(eq(mcpApiKeys.orgId, orgId))
      .orderBy(desc(mcpApiKeys.createdAt));
  }

  async markUsed(id: string): Promise<void> {
    await this.db.update(mcpApiKeys).set({ lastUsedAt: nowSeconds() }).where(eq(mcpApiKeys.id, id));
  }

  async revoke(id: string, orgId: string): Promise<boolean> {
    const rows = await this.db
      .update(mcpApiKeys)
      .set({ revokedAt: nowSeconds() })
      .where(and(eq(mcpApiKeys.id, id), eq(mcpApiKeys.orgId, orgId), isNull(mcpApiKeys.revokedAt)))
      .returning({ id: mcpApiKeys.id });
    return rows.length > 0;
  }
}

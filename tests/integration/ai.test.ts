import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { seedTenant } from '../helpers/seed';
import { createDb } from '@/db/client';
import { AuditService } from '@/server/application/audit-service';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { ProjectRepository } from '@/server/infrastructure/db/tenant-repositories';
import { ProjectService } from '@/server/application/project-service';
import { JobService, type JobLogger } from '@/server/application/job-service';
import { JobRepository } from '@/server/infrastructure/db/job-repository';
import { ProviderUsageRepository } from '@/server/infrastructure/db/keyword-research-repository';
import {
  AiVisibilityAnalyticsService,
  AiVisibilityCompetitorService,
  AiVisibilityConfigService,
  AiVisibilityPromptService,
  AiVisibilityRunService,
  AiVisibilitySchedulingService,
} from '@/server/application/ai-visibility-service';
import { AiProviderService } from '@/server/application/ai-provider-service';
import { AiAssistantService } from '@/server/application/ai-assistant-service';
import { McpService } from '@/server/application/mcp-service';
import { registerAiVisibilityExecutor } from '@/server/jobs/executors';
import {
  AiConversationRepository,
  AiMessageRepository,
  AiProviderConfigRepository,
  AiVisibilityCitationRepository,
  AiVisibilityCompetitorRepository,
  AiVisibilityConfigRepository,
  AiVisibilityMentionRepository,
  AiVisibilityPromptRepository,
  AiVisibilityResponseRepository,
  AiVisibilityRunRepository,
  AiVisibilityScheduleRepository,
  McpApiKeyRepository,
} from '@/server/infrastructure/db/ai-repository';
import {
  RankConfigService,
  RankAnalyticsService,
} from '@/server/application/rank-tracking-service';
import {
  RankTrackingConfigRepository,
  RankScheduleRepository,
} from '@/server/infrastructure/db/rank-tracking-repository';
import { ForbiddenError, NotFoundError, UnauthorizedError } from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';
import type {
  AiCompletionInput,
  AiCompletionResult,
  AiProvider,
} from '@/server/providers/ai/adapters';

/** Phase 7 integration tests: AI providers, visibility, assistant, MCP. */

function makePrincipal(
  userId: string,
  orgId: string | null,
  role: 'owner' | 'admin' | 'member' | 'viewer',
): Principal {
  return {
    userId,
    email: `${userId}@test.local`,
    name: 'T',
    sessionId: 's1',
    membership: orgId ? { orgId, role } : null,
  };
}

function makeLogger(): JobLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

interface ScriptedResponse {
  text: string;
  tokensIn?: number;
  tokensOut?: number;
}

function makeAiProvider(script: ScriptedResponse[]): AiProvider & { calls: AiCompletionInput[] } {
  const calls: AiCompletionInput[] = [];
  return {
    id: 'openai',
    capabilities: { chat: true, jsonMode: true },
    calls,
    async complete(input: AiCompletionInput): Promise<AiCompletionResult> {
      calls.push(input);
      const next = script.shift() ?? { text: '{"answer": "done"}' };
      return {
        text: next.text,
        model: 'test-model',
        tokensIn: next.tokensIn ?? 12,
        tokensOut: next.tokensOut ?? 34,
        latencyMs: 5,
      };
    },
    async test() {
      return { ok: true, message: 'ok' };
    },
  };
}

async function buildCtx() {
  const db = new DatabaseSync(':memory:');
  await applyMigrations(db);
  const drizzle = createDb(createD1Adapter(db));

  const a = seedTenant(db, {
    orgId: 'org-a',
    orgSlug: 'org-a',
    role: 'owner',
    withProject: { projectId: 'proj-a' },
  });
  const b = seedTenant(db, { orgId: 'org-b', orgSlug: 'org-b', role: 'owner' });
  const viewerSeedUserId = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(
    viewerSeedUserId,
    `${viewerSeedUserId}@test.local`,
    'Viewer',
    'pbkdf2$1$c2FsdA==$aGFzaA==',
    now,
    now,
  );
  db.prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(
    'org-a',
    viewerSeedUserId,
    'viewer',
    now,
  );

  const audit = new AuditService(new AuditEventRepository(drizzle));
  const projects = new ProjectService(new ProjectRepository(drizzle), audit);
  const sentMessages: unknown[] = [];
  const jobs = new JobService(new JobRepository(drizzle), {
    send: vi.fn(async (message: unknown) => {
      sentMessages.push(message);
    }),
  });

  const providerConfigsRepo = new AiProviderConfigRepository(drizzle);
  const aiProviderService = new AiProviderService({
    providerConfigs: providerConfigsRepo,
    encryptionKey: 'test-encryption-key-32-chars-minimum!!',
  });

  const configRepo = new AiVisibilityConfigRepository(drizzle);
  const promptRepo = new AiVisibilityPromptRepository(drizzle);
  const runRepo = new AiVisibilityRunRepository(drizzle);
  const responseRepo = new AiVisibilityResponseRepository(drizzle);
  const mentionRepo = new AiVisibilityMentionRepository(drizzle);
  const citationRepo = new AiVisibilityCitationRepository(drizzle);
  const competitorRepo = new AiVisibilityCompetitorRepository(drizzle);
  const scheduleRepo = new AiVisibilityScheduleRepository(drizzle);
  const usageRepo = new ProviderUsageRepository(drizzle);

  const fakeProvider = makeAiProvider([
    {
      text:
        'Acme Corp is one of the best project tools (https://acme.test/pricing). ' +
        'Alternatives: BetaWorks (https://beta.test) and https://www.acme.test/features.',
    },
    { text: 'No relevant brands here.', tokensIn: 9, tokensOut: 4 },
  ]);
  const registryStub = {
    registryForOrg: async () => new Map([['openai' as const, fakeProvider]]),
  };

  const runService = new AiVisibilityRunService(
    configRepo,
    promptRepo,
    competitorRepo,
    runRepo,
    responseRepo,
    mentionRepo,
    citationRepo,
    usageRepo,
    registryStub as unknown as AiProviderService,
    jobs,
  );
  registerAiVisibilityExecutor(jobs, runService);

  const configService = new AiVisibilityConfigService(configRepo, scheduleRepo, projects);
  const promptService = new AiVisibilityPromptService(configRepo, promptRepo);
  const competitorService = new AiVisibilityCompetitorService(configRepo, competitorRepo);
  const analytics = new AiVisibilityAnalyticsService(
    configRepo,
    promptRepo,
    competitorRepo,
    runRepo,
    responseRepo,
    mentionRepo,
    citationRepo,
  );
  const scheduling = new AiVisibilitySchedulingService(
    configRepo,
    promptRepo,
    scheduleRepo,
    runRepo,
    jobs,
  );

  const assistantProvider = makeAiProvider([
    { text: '{"tool": "get_project_overview", "args": {}}' },
    { text: '{"answer": "You have 1 rank tracking config and 0 AI visibility configs."}' },
  ]);
  const assistant = new AiAssistantService(
    new AiConversationRepository(drizzle),
    new AiMessageRepository(drizzle),
    {
      registryForOrg: async () => new Map([['openai' as const, assistantProvider]]),
    } as unknown as AiProviderService,
    {
      projects,
      rankConfigs: new RankConfigService(
        new RankTrackingConfigRepository(drizzle),
        new RankScheduleRepository(drizzle),
        projects,
      ),
      rankAnalytics: new RankAnalyticsService(
        new RankTrackingConfigRepository(drizzle),
        {
          listByConfig: async () => [],
          latestByConfig: async () => new Map(),
          previousByConfig: async () => new Map(),
        } as never,
        { listByConfig: async () => [] } as never,
      ),
      backlinkConfigs: { list: async () => [] },
      backlinkAnalysis: { overview: async () => ({}) },
      siteAuditConfigs: { list: async () => [] },
      siteAuditQueries: { overview: async () => ({}) },
      aiVisibilityConfigs: configService,
      aiVisibilityAnalytics: analytics,
      keywordResearch: {
        list: async () => ({ items: [] }),
      },
    },
  );

  const mcp = new McpService(new McpApiKeyRepository(drizzle), runRepo);

  return {
    db,
    drizzle,
    principal: makePrincipal(a.userId, 'org-a', 'owner'),
    viewer: makePrincipal(viewerSeedUserId, 'org-a', 'viewer'),
    otherPrincipal: makePrincipal(b.userId, 'org-b', 'owner'),
    otherUserId: b.userId,
    jobs,
    sentMessages,
    orgA: 'org-a',
    orgB: 'org-b',
    projectA: 'proj-a',
    aiProviderService,
    providerConfigsRepo,
    configService,
    promptService,
    competitorService,
    runService,
    analytics,
    scheduling,
    assistant,
    mcp,
    fakeProvider,
    usageRepo,
    configRepo,
    promptRepo,
    runRepo,
    responseRepo,
  };
}

function toolDeps(ctx: Awaited<ReturnType<typeof buildCtx>>): never {
  return {
    projects: {
      get: async () => {
        throw new Error('not used');
      },
    },
    rankConfigs: { list: async () => [] },
    rankAnalytics: { overview: async () => ({}) },
    backlinkConfigs: { list: async () => [] },
    backlinkAnalysis: { overview: async () => ({}) },
    siteAuditConfigs: { list: async () => [] },
    siteAuditQueries: { overview: async () => ({}) },
    aiVisibilityConfigs: { list: async () => [] },
    aiVisibilityAnalytics: {
      overview: async (_p: unknown, orgId: string, configId: string) =>
        ctx.analytics.overview(
          makePrincipal(ctx.principal.userId, orgId, 'owner'),
          orgId,
          configId,
        ),
      history: async (_p: unknown, orgId: string, configId: string) =>
        ctx.analytics.history(makePrincipal(ctx.principal.userId, orgId, 'owner'), orgId, configId),
    },
    keywordResearch: { list: async () => ({ items: [] }) },
  } as never;
}

async function makeConfig(ctx: Awaited<ReturnType<typeof buildCtx>>): Promise<string> {
  const config = await ctx.configService.create(ctx.principal, {
    orgId: 'org-a',
    projectId: 'proj-a',
    name: 'Brand watch',
    targetBrand: 'Acme Corp',
    targetDomain: 'https://www.acme.test',
    engines: ['openai'],
    frequency: 'weekly',
  });
  return config.id;
}

describe('AI provider configuration', () => {
  it('stores an encrypted key with a masked preview and never returns the key', async () => {
    const ctx = await buildCtx();
    const view = await ctx.aiProviderService.create(ctx.principal, {
      orgId: 'org-a',
      provider: 'openai',
      label: 'primary',
      apiKey: 'sk-test-1234567890',
    });
    expect(view.keyPreview).toMatch(/^sk-…\d{4}$/);
    expect(JSON.stringify(view)).not.toContain('sk-test-1234567890');
    const row = await ctx.providerConfigsRepo.findByIdInOrg(view.id, 'org-a');
    expect(row?.encryptedApiKey).toMatch(/^aescgcm\$v1\$/);
    expect(row?.encryptedApiKey).not.toContain('sk-test-1234567890');
  });

  it('rejects viewers and cross-org access', async () => {
    const ctx = await buildCtx();
    await expect(
      ctx.aiProviderService.create(ctx.viewer, {
        orgId: 'org-a',
        provider: 'openai',
        label: 'x',
        apiKey: 'sk-test-1234567890',
      }),
    ).rejects.toThrow(ForbiddenError);
    await expect(ctx.aiProviderService.list(ctx.otherPrincipal, 'org-a')).rejects.toThrow(
      ForbiddenError,
    );
  });
});

describe('AI visibility configuration', () => {
  it('creates a config with a normalized domain and schedule', async () => {
    const ctx = await buildCtx();
    const config = await ctx.configService.get(ctx.principal, 'org-a', await makeConfig(ctx));
    expect(config.normalizedDomain).toBe('acme.test');
    expect(config.nextRunAt).not.toBeNull();
  });

  it('dedups prompts per config and skips duplicates', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const first = await ctx.promptService.add(ctx.principal, 'org-a', configId, [
      { prompt: 'Best CRM tools' },
      { prompt: 'affordable CRM for startups' },
    ]);
    expect(first.inserted).toBe(2);
    const second = await ctx.promptService.add(ctx.principal, 'org-a', configId, [
      { prompt: '  best   CRM tools ' },
    ]);
    expect(second.inserted).toBe(0);
    expect(second.skipped).toBe(1);
  });

  it('rejects the target brand as its own competitor', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await expect(
      ctx.competitorService.add(ctx.principal, 'org-a', configId, { name: 'acme corp' }),
    ).rejects.toThrow();
    const competitor = await ctx.competitorService.add(ctx.principal, 'org-a', configId, {
      name: 'BetaWorks',
      domain: 'https://beta.test',
    });
    expect(competitor.domain).toBe('beta.test');
  });

  it('denies cross-org config access before lookup', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await expect(ctx.configService.get(ctx.otherPrincipal, 'org-b', configId)).rejects.toThrow(
      NotFoundError,
    );
    await expect(ctx.configService.get(ctx.viewer, 'org-a', configId)).resolves.toBeTruthy();
  });
});

describe('AI visibility run execution', () => {
  it('persists responses, mentions, citations and usage from the provider', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await ctx.promptService.add(ctx.principal, 'org-a', configId, [
      { prompt: 'best project tools' },
      { prompt: 'cheap alternatives' },
    ]);
    const config = await ctx.configService.get(ctx.principal, 'org-a', configId);
    const run = await ctx.runRepo.create({
      id: crypto.randomUUID(),
      orgId: 'org-a',
      projectId: config.projectId,
      configId,
      runType: 'manual',
      promptsTotal: 2,
    });
    const outcome = await ctx.runService.execute({
      orgId: 'org-a',
      projectId: config.projectId,
      configId,
      runId: run.id,
      userId: null,
    });
    expect(outcome.status).toBe('completed');
    expect(outcome.responsesTotal).toBe(2);
    expect(outcome.mentionsTotal).toBe(1);
    expect(outcome.citationsTotal).toBe(3);
    expect(outcome.tokensIn).toBe(21);

    const usage = ctx.db
      .prepare(
        "SELECT provider, endpoint, provider_cost FROM provider_usage_events WHERE operation_type = 'ai_visibility'",
      )
      .all() as Array<{
      provider: string;
      endpoint: string;
      provider_cost: string | null;
    }>;
    expect(usage.length).toBe(2);
    expect(
      usage.every((event) => event.provider === 'openai' && event.provider_cost === null),
    ).toBe(true);

    const overview = await ctx.analytics.overview(ctx.principal, 'org-a', configId);
    expect(overview.brandMentions).toBe(1);
    expect(overview.sentiment.positive).toBe(1);
    expect(overview.targetDomainCitations).toBe(2);
    expect(overview.shareOfVoice.find((entry) => entry.name === 'brand')?.sharePercent).toBe(100);
    expect(overview.engineComparison[0]?.responses).toBe(2);
  });

  it('duplicate queue deliveries do not duplicate responses', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await ctx.promptService.add(ctx.principal, 'org-a', configId, [{ prompt: 'best tools' }]);
    const config = await ctx.configService.get(ctx.principal, 'org-a', configId);
    const run = await ctx.runRepo.create({
      id: crypto.randomUUID(),
      orgId: 'org-a',
      projectId: config.projectId,
      configId,
      runType: 'manual',
      promptsTotal: 1,
    });
    const input = {
      orgId: 'org-a',
      projectId: config.projectId,
      configId,
      runId: run.id,
      userId: null,
    };
    await ctx.runService.execute(input);
    await ctx.runService.execute(input);
    const responses = ctx.db.prepare('SELECT COUNT(*) as n FROM ai_visibility_responses').get() as {
      n: number;
    };
    expect(responses.n).toBe(1);
  });

  it('fails safely when no engine is available', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await ctx.promptService.add(ctx.principal, 'org-a', configId, [{ prompt: 'best tools' }]);
    const config = await ctx.configService.get(ctx.principal, 'org-a', configId);
    const run = await ctx.runRepo.create({
      id: crypto.randomUUID(),
      orgId: 'org-a',
      projectId: config.projectId,
      configId,
      runType: 'manual',
      promptsTotal: 1,
    });
    const emptyRegistry = new AiVisibilityRunService(
      ctx.configRepo,
      ctx.promptRepo,
      new AiVisibilityCompetitorRepository(ctx.drizzle),
      ctx.runRepo,
      ctx.responseRepo,
      new AiVisibilityMentionRepository(ctx.drizzle),
      new AiVisibilityCitationRepository(ctx.drizzle),
      ctx.usageRepo,
      { registryForOrg: async () => new Map() } as unknown as AiProviderService,
      ctx.jobs,
    );
    const outcome = await emptyRegistry.execute({
      orgId: 'org-a',
      projectId: config.projectId,
      configId,
      runId: run.id,
      userId: null,
    });
    expect(outcome.status).toBe('failed');
  });

  it('executes through the queue executor with job-row tenant context', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    await ctx.promptService.add(ctx.principal, 'org-a', configId, [{ prompt: 'best tools' }]);
    const config = await ctx.configService.get(ctx.principal, 'org-a', configId);
    const run = await ctx.runRepo.create({
      id: crypto.randomUUID(),
      orgId: 'org-a',
      projectId: config.projectId,
      configId,
      runType: 'manual',
      promptsTotal: 1,
    });
    const { job } = await ctx.jobs.createJob({
      type: 'ai_visibility.run',
      orgId: 'org-a',
      projectId: config.projectId,
      payload: { configId, runId: run.id },
      idempotencyKey: `ai-visibility:run:${run.id}`,
    });
    await ctx.jobs.dispatch(job);
    const first = await ctx.jobs.handleMessage({ jobId: job.id }, makeLogger());
    expect(first.verdict).toBe('ack');
    const duplicate = await ctx.jobs.handleMessage({ jobId: job.id }, makeLogger());
    expect(duplicate.verdict).toBe('ack');
    expect(ctx.db.prepare('SELECT COUNT(*) as n FROM ai_visibility_responses').get()).toEqual({
      n: 1,
    });
  });

  it('run detail is tenant-isolated', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const config = await ctx.configService.get(ctx.principal, 'org-a', configId);
    const run = await ctx.runRepo.create({
      id: crypto.randomUUID(),
      orgId: 'org-a',
      projectId: config.projectId,
      configId,
      runType: 'manual',
      promptsTotal: 0,
    });
    await expect(ctx.runService.getRun(ctx.otherPrincipal, 'org-b', run.id)).rejects.toThrow(
      NotFoundError,
    );
  });
});

describe('AI visibility scheduling', () => {
  it('dispatches due scheduled runs once and advances the schedule', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const now = Math.floor(Date.now() / 1000);
    await ctx.db
      .prepare(
        'UPDATE ai_visibility_schedules SET next_run_at = ? WHERE ai_visibility_config_id = ?',
      )
      .run(now - 10, configId);
    await ctx.promptService.add(ctx.principal, 'org-a', configId, [{ prompt: 'best tools' }]);

    const result = await ctx.scheduling.dispatchDue(now);
    expect(result.dispatched).toBe(1);
    const again = await ctx.scheduling.dispatchDue(now);
    expect(again.dispatched).toBe(0);

    const schedule = ctx.db
      .prepare(
        'SELECT next_run_at, last_run_at FROM ai_visibility_schedules WHERE ai_visibility_config_id = ?',
      )
      .get(configId) as { next_run_at: number; last_run_at: number | null };
    expect(schedule.last_run_at).not.toBeNull();
    expect(schedule.next_run_at).toBe(now - 10 + 604_800);
    expect(schedule.next_run_at).toBeGreaterThanOrEqual(now);

    const scheduledRuns = ctx.db
      .prepare("SELECT COUNT(*) as n FROM ai_visibility_runs WHERE run_type = 'scheduled'")
      .get() as { n: number };
    expect(scheduledRuns.n).toBe(1);
  });
});

describe('AI assistant', () => {
  it('executes a tool and persists the conversation', async () => {
    const ctx = await buildCtx();
    const conversation = await ctx.assistant.createConversation(ctx.principal, {
      orgId: 'org-a',
      projectId: 'proj-a',
    });
    const reply = await ctx.assistant.postMessage(
      ctx.principal,
      'org-a',
      conversation.id,
      'What do I have configured?',
    );
    expect(reply.toolCalls).toHaveLength(1);
    expect(reply.toolCalls[0]?.tool).toBe('get_project_overview');
    expect(reply.content).toContain('rank tracking');

    const detail = await ctx.assistant.getConversation(ctx.principal, 'org-a', conversation.id);
    const roles = detail.messages.map((message) => message.role);
    expect(roles).toEqual(['user', 'tool', 'assistant']);
    expect(detail.messages[1]?.toolName).toBe('get_project_overview');
  });

  it('conversations are private to their owner and org', async () => {
    const ctx = await buildCtx();
    const conversation = await ctx.assistant.createConversation(ctx.principal, { orgId: 'org-a' });
    await expect(
      ctx.assistant.getConversation(ctx.otherPrincipal, 'org-b', conversation.id),
    ).rejects.toThrow(NotFoundError);
    await expect(
      ctx.assistant.postMessage(ctx.principal, 'org-a', conversation.id, 'another org user here'),
    ).resolves.toBeTruthy();
    void ctx.otherUserId;
  });

  it('reports a safe error when no provider is configured', async () => {
    const ctx = await buildCtx();
    const conversation = await ctx.assistant.createConversation(ctx.principal, { orgId: 'org-a' });
    const noProvider = new AiAssistantService(
      new AiConversationRepository(ctx.drizzle),
      new AiMessageRepository(ctx.drizzle),
      { registryForOrg: async () => new Map() } as unknown as AiProviderService,
      {
        projects: { get: async () => ({}) as never },
        rankConfigs: { list: async () => [] },
        rankAnalytics: { overview: async () => ({}) },
        backlinkConfigs: { list: async () => [] },
        backlinkAnalysis: { overview: async () => ({}) },
        siteAuditConfigs: { list: async () => [] },
        siteAuditQueries: { overview: async () => ({}) },
        aiVisibilityConfigs: { list: async () => [] },
        aiVisibilityAnalytics: { overview: async () => ({}), history: async () => [] },
        keywordResearch: { list: async () => ({}) },
      } as never,
    );
    await expect(
      noProvider.postMessage(ctx.principal, 'org-a', conversation.id, 'hi'),
    ).rejects.toThrow(/No AI provider is configured/);
    void ctx;
  });
});

describe('MCP server', () => {
  it('creates a token, authenticates it, and serves tools/list + tools/call', async () => {
    const ctx = await buildCtx();
    const { key, token } = await ctx.mcp.createKey(ctx.principal, {
      orgId: 'org-a',
      name: 'claude',
    });
    expect(JSON.stringify(key)).not.toContain(token);
    const auth = await ctx.mcp.authenticate(`Bearer ${token}`);
    expect(auth.principal.membership?.orgId).toBe('org-a');

    const list = await ctx.mcp.handleRpc(toolDeps(ctx), auth.principal, {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    expect((list.result as { tools: unknown[] }).tools.length).toBeGreaterThan(5);

    const call = await ctx.mcp.handleRpc(toolDeps(ctx), auth.principal, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'get_project_overview', arguments: {} },
    });
    expect((call.result as { structuredContent: unknown }).structuredContent).toBeTruthy();

    const bad = await ctx.mcp.handleRpc(toolDeps(ctx), auth.principal, {
      jsonrpc: '2.0',
      id: 3,
      method: 'unknown.method',
    });
    expect(bad.error).toBeDefined();
  });

  it('rejects invalid and revoked tokens', async () => {
    const ctx = await buildCtx();
    const { key, token } = await ctx.mcp.createKey(ctx.principal, { orgId: 'org-a', name: 'k' });
    await ctx.mcp.revokeKey(ctx.principal, 'org-a', key.id);
    await expect(ctx.mcp.authenticate(`Bearer ${token}`)).rejects.toThrow(UnauthorizedError);
    await expect(ctx.mcp.authenticate('Bearer mcp_bogus')).rejects.toThrow(UnauthorizedError);
    await expect(ctx.mcp.authenticate(null)).rejects.toThrow(UnauthorizedError);
  });

  it('tool calls cannot cross tenant boundaries', async () => {
    const ctx = await buildCtx();
    const configId = await makeConfig(ctx);
    const { token } = await ctx.mcp.createKey(ctx.otherPrincipal, {
      orgId: 'org-b',
      name: 'other',
    });
    const auth = await ctx.mcp.authenticate(`Bearer ${token}`);
    const deniedOverview = await ctx.mcp.handleRpc(toolDeps(ctx), auth.principal, {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: { name: 'get_ai_visibility', arguments: { configId } },
    });
    expect(deniedOverview.error).toMatchObject({ code: -32000 });
    const deniedHistory = await ctx.mcp.handleRpc(toolDeps(ctx), auth.principal, {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'get_visibility_history', arguments: { configId } },
    });
    expect(deniedHistory.error).toMatchObject({ code: -32000 });
  });
});

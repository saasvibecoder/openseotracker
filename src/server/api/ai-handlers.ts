import { parseJsonBody, readJson, requirePrincipal, type ApiContext } from './handlers';
import { jsonOk } from './responses';
import {
  addAiCompetitorRequest,
  addAiPromptsRequest,
  createAiProviderRequest,
  createAiVisibilityConfigRequest,
  createAssistantConversationRequest,
  createMcpKeyRequest,
  postAssistantMessageRequest,
  updateAiPromptRequest,
  updateAiProviderRequest,
  updateAiVisibilityConfigRequest,
} from './contracts';

/**
 * AI API handlers (Phase 7): provider configuration, AI visibility,
 * assistant conversations, MCP key management. Same conventions as
 * Phases 2–6: authenticate, org scoping enforced in the service layer,
 * path IDs parsed from the URL so handlers are self-sufficient in tests.
 */

function pathId(request: Request, position: number): string {
  const segments = new URL(request.url).pathname.split('/').filter(Boolean);
  return segments[position] ?? '';
}

// --- AI providers ----------------------------------------------------------------

export async function handleCreateAiProvider(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createAiProviderRequest, await readJson(request));
  const provider = await ctx.services.aiProviders.create(principal, input);
  return jsonOk({ provider });
}

export async function handleListAiProviders(_request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const url = new URL(_request.url);
  const orgId = url.searchParams.get('orgId') ?? '';
  const providers = await ctx.services.aiProviders.list(principal, orgId);
  return jsonOk({ providers });
}

export async function handleUpdateAiProvider(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const input = parseJsonBody(updateAiProviderRequest, await readJson(request));
  const provider = await ctx.services.aiProviders.update(principal, input.orgId, id, {
    label: input.label,
    enabled: input.enabled,
    apiKey: input.apiKey,
    baseUrl: input.baseUrl ?? undefined,
    defaultModel: input.defaultModel ?? undefined,
  });
  return jsonOk({ provider });
}

export async function handleDeleteAiProvider(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  await ctx.services.aiProviders.delete(principal, orgId, id);
  return jsonOk({ ok: true });
}

export async function handleTestAiProvider(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const result = await ctx.services.aiProviders.test(principal, orgId, id);
  return jsonOk(result);
}

// --- AI visibility -----------------------------------------------------------------

export async function handleCreateAiVisibilityConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createAiVisibilityConfigRequest, await readJson(request));
  const config = await ctx.services.aiVisibilityConfigs.create(principal, input);
  return jsonOk({ config });
}

export async function handleListAiVisibilityConfigs(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const configs = await ctx.services.aiVisibilityConfigs.list(principal, orgId);
  return jsonOk({ configs });
}

export async function handleGetAiVisibilityConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const config = await ctx.services.aiVisibilityConfigs.get(principal, orgId, id);
  return jsonOk({ config });
}

export async function handleUpdateAiVisibilityConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const input = parseJsonBody(updateAiVisibilityConfigRequest, await readJson(request));
  const config = await ctx.services.aiVisibilityConfigs.update(principal, input.orgId, id, {
    name: input.name,
    targetBrand: input.targetBrand,
    targetDomain: input.targetDomain,
    engines: input.engines,
    frequency: input.frequency,
    status: input.status,
  });
  return jsonOk({ config });
}

export async function handleDeleteAiVisibilityConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  await ctx.services.aiVisibilityConfigs.delete(principal, orgId, id);
  return jsonOk({ ok: true });
}

export async function handleAddAiPrompts(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const input = parseJsonBody(addAiPromptsRequest, await readJson(request));
  const result = await ctx.services.aiVisibilityPrompts.add(
    principal,
    input.orgId,
    configId,
    input.prompts,
  );
  return jsonOk(result);
}

export async function handleListAiPrompts(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const prompts = await ctx.services.aiVisibilityPrompts.list(principal, orgId, configId);
  return jsonOk({ prompts });
}

export async function handleUpdateAiPrompt(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const input = parseJsonBody(updateAiPromptRequest, await readJson(request));
  await ctx.services.aiVisibilityPrompts.setStatus(principal, input.orgId, id, input.status);
  return jsonOk({ ok: true });
}

export async function handleDeleteAiPrompt(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  await ctx.services.aiVisibilityPrompts.delete(principal, orgId, id);
  return jsonOk({ ok: true });
}

export async function handleAddAiCompetitor(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const input = parseJsonBody(addAiCompetitorRequest, await readJson(request));
  const competitor = await ctx.services.aiVisibilityCompetitors.add(
    principal,
    input.orgId,
    configId,
    {
      name: input.name,
      domain: input.domain ?? null,
    },
  );
  return jsonOk({ competitor });
}

export async function handleListAiCompetitors(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const competitors = await ctx.services.aiVisibilityCompetitors.list(principal, orgId, configId);
  return jsonOk({ competitors });
}

export async function handleDeleteAiCompetitor(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  await ctx.services.aiVisibilityCompetitors.delete(principal, orgId, id);
  return jsonOk({ ok: true });
}

export async function handleStartAiVisibilityRun(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const result = await ctx.services.aiVisibilityRuns.start(principal, orgId, configId);
  return jsonOk(result);
}

export async function handleGetAiVisibilityRun(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const runId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const detail = await ctx.services.aiVisibilityRuns.getRun(principal, orgId, runId);
  return jsonOk(detail);
}

export async function handleListAiVisibilityRuns(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const runs = await ctx.services.aiVisibilityRuns.listRuns(principal, orgId, configId);
  return jsonOk({ runs });
}

export async function handleAiVisibilityOverview(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const overview = await ctx.services.aiVisibilityAnalytics.overview(principal, orgId, configId);
  return jsonOk({ overview });
}

export async function handleAiVisibilityHistory(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const history = await ctx.services.aiVisibilityAnalytics.history(principal, orgId, configId);
  return jsonOk({ history });
}

// --- Assistant -----------------------------------------------------------------------

export async function handleCreateAssistantConversation(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createAssistantConversationRequest, await readJson(request));
  const conversation = await ctx.services.aiAssistant.createConversation(principal, input);
  return jsonOk({ conversation });
}

export async function handleListAssistantConversations(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const conversations = await ctx.services.aiAssistant.listConversations(principal, orgId);
  return jsonOk({ conversations });
}

export async function handleGetAssistantConversation(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const conversationId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const detail = await ctx.services.aiAssistant.getConversation(principal, orgId, conversationId);
  return jsonOk(detail);
}

export async function handlePostAssistantMessage(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const conversationId = pathId(request, 3);
  const input = parseJsonBody(postAssistantMessageRequest, await readJson(request));
  const reply = await ctx.services.aiAssistant.postMessage(
    principal,
    input.orgId,
    conversationId,
    input.content,
  );
  return jsonOk({ reply });
}

export async function handleArchiveAssistantConversation(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const conversationId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  await ctx.services.aiAssistant.archiveConversation(principal, orgId, conversationId);
  return jsonOk({ ok: true });
}

// --- MCP keys ------------------------------------------------------------------------

export async function handleCreateMcpKey(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createMcpKeyRequest, await readJson(request));
  const created = await ctx.services.mcp.createKey(principal, input);
  return jsonOk({ key: created.key, token: created.token });
}

export async function handleListMcpKeys(_request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(_request.url).searchParams.get('orgId') ?? '';
  const keys = await ctx.services.mcp.listKeys(principal, orgId);
  return jsonOk({ keys });
}

export async function handleRevokeMcpKey(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const id = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  await ctx.services.mcp.revokeKey(principal, orgId, id);
  return jsonOk({ ok: true });
}

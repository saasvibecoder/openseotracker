import { parseJsonBody, readJson, requirePrincipal, type ApiContext } from './handlers';
import { jsonOk } from './responses';
import {
  addRankCompetitorRequest,
  addRankKeywordsRequest,
  createRankAlertRuleRequest,
  createRankConfigRequest,
  createRankExportRequest,
  importRankKeywordsRequest,
  rankAlertActionRequest,
  rankKeywordStatusRequest,
  runRankCheckRequest,
  updateRankAlertRuleRequest,
  updateRankConfigRequest,
} from './contracts';

/**
 * Rank tracking API handlers (Phase 3). Same conventions as the Phase 2
 * handlers: authenticate, resolve org/project authorization inside the
 * service layer, parse path IDs from the URL, never trust client-supplied
 * org scoping beyond the Zod-validated shape.
 */

function pathId(request: Request, position: number): string {
  const segments = new URL(request.url).pathname.split('/').filter(Boolean);
  return segments[position] ?? '';
}

function intParam(params: URLSearchParams, name: string): number | undefined {
  const raw = params.get(name);
  if (raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

// --- Configurations ---------------------------------------------------------

export async function handleCreateRankConfig(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createRankConfigRequest, await readJson(request));
  const config = await ctx.services.rankConfigs.create(principal, input);
  return jsonOk(config, { status: 201 });
}

export async function handleListRankConfigs(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId');
  if (!orgId) return jsonOk({ items: [] });
  const projectId = params.get('projectId') ?? undefined;
  const items = await ctx.services.rankConfigs.list(principal, orgId, projectId);
  return jsonOk({ items });
}

export async function handleGetRankConfig(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const config = await ctx.services.rankConfigs.get(principal, orgId ?? '', configId);
  return jsonOk(config);
}

export async function handleUpdateRankConfig(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const input = parseJsonBody(updateRankConfigRequest, await readJson(request));
  const { status, ...patch } = input;
  let config = await ctx.services.rankConfigs.update(principal, orgId ?? '', configId, patch);
  if (status !== undefined && config?.status !== status) {
    config = await ctx.services.rankConfigs.setStatus(principal, orgId ?? '', configId, status);
  }
  return jsonOk(config);
}

export async function handleDeleteRankConfig(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  await ctx.services.rankConfigs.delete(principal, orgId ?? '', configId);
  return jsonOk({ ok: true });
}

// --- Tracked keywords -------------------------------------------------------

export async function handleAddRankKeywords(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const input = parseJsonBody(addRankKeywordsRequest, await readJson(request));
  const result = await ctx.services.rankKeywords.add(
    principal,
    input.orgId,
    configId,
    input.keywords,
    input.tags,
    input.sourceResearchId ?? null,
  );
  return jsonOk(result, { status: 201 });
}

export async function handleImportRankKeywords(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const input = parseJsonBody(importRankKeywordsRequest, await readJson(request));
  const result = await ctx.services.rankKeywords.importFromResearch(
    principal,
    input.orgId,
    configId,
    input.researchId,
    input.limit,
  );
  return jsonOk(result, { status: 201 });
}

export async function handleListRankKeywords(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const items = await ctx.services.rankKeywords.list(
    principal,
    new URL(request.url).searchParams.get('orgId') ?? '',
    configId,
  );
  return jsonOk({ items });
}

export async function handleUpdateRankKeyword(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const keywordId = pathId(request, 3);
  const input = parseJsonBody(rankKeywordStatusRequest, await readJson(request));
  const keyword = await ctx.services.rankKeywords.setStatus(
    principal,
    input.orgId,
    keywordId,
    input.status,
  );
  return jsonOk(keyword);
}

export async function handleDeleteRankKeyword(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const keywordId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const result = await ctx.services.rankKeywords.delete(principal, orgId ?? '', keywordId);
  return jsonOk(result);
}

export async function handleRankKeywordHistory(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const keywordId = pathId(request, 3);
  const params = new URL(request.url).searchParams;
  const result = await ctx.services.rankKeywords.history(
    principal,
    params.get('orgId') ?? '',
    keywordId,
    {
      from: intParam(params, 'from'),
      to: intParam(params, 'to'),
    },
  );
  return jsonOk(result);
}

// --- Rank checks ------------------------------------------------------------

export async function handleRunRankCheck(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const input = parseJsonBody(runRankCheckRequest, await readJson(request));
  const outcome = await ctx.services.rankCheck.execute({
    orgId: input.orgId,
    projectId: '',
    configId,
    keywordId: input.keywordId,
    userId: principal.userId,
  });
  return jsonOk(outcome);
}

// --- Analytics --------------------------------------------------------------

export async function handleRankConfigOverview(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const params = new URL(request.url).searchParams;
  const overview = await ctx.services.rankAnalytics.overview(
    principal,
    params.get('orgId') ?? '',
    configId,
    {
      from: intParam(params, 'from'),
      to: intParam(params, 'to'),
    },
  );
  return jsonOk(overview);
}

export async function handleRankConfigHistory(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const params = new URL(request.url).searchParams;
  const result = await ctx.services.rankAnalytics.history(
    principal,
    params.get('orgId') ?? '',
    configId,
    {
      from: intParam(params, 'from'),
      to: intParam(params, 'to'),
    },
  );
  return jsonOk(result);
}

// --- Competitors ------------------------------------------------------------

export async function handleListRankCompetitors(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const items = await ctx.services.rankCompetitors.list(
    principal,
    new URL(request.url).searchParams.get('orgId') ?? '',
    configId,
  );
  return jsonOk({ items });
}

export async function handleAddRankCompetitor(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const input = parseJsonBody(addRankCompetitorRequest, await readJson(request));
  const competitor = await ctx.services.rankCompetitors.add(
    principal,
    input.orgId,
    configId,
    input.domain,
    input.displayName ?? null,
  );
  return jsonOk(competitor, { status: 201 });
}

export async function handleDeleteRankCompetitor(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const competitorId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const result = await ctx.services.rankCompetitors.delete(principal, orgId ?? '', competitorId);
  return jsonOk(result);
}

// --- Alerts -----------------------------------------------------------------

export async function handleListRankAlerts(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const configId = pathId(request, 3);
  const params = new URL(request.url).searchParams;
  const [rules, events] = await Promise.all([
    ctx.services.rankAlerts.listRules(principal, params.get('orgId') ?? '', configId),
    ctx.services.rankAlerts.listEvents(
      principal,
      params.get('orgId') ?? '',
      configId,
      Number(params.get('limit') ?? '100') || 100,
    ),
  ]);
  return jsonOk({ rules, events });
}

export async function handleCreateRankAlertRule(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createRankAlertRuleRequest, await readJson(request));
  const rule = await ctx.services.rankAlerts.createRule(principal, input.orgId, {
    trackingConfigId: input.trackingConfigId,
    trackedKeywordId: input.trackedKeywordId ?? null,
    alertType: input.alertType,
    threshold: input.threshold ?? null,
  });
  return jsonOk(rule, { status: 201 });
}

export async function handleUpdateRankAlertRule(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const ruleId = pathId(request, 3);
  const input = parseJsonBody(updateRankAlertRuleRequest, await readJson(request));
  const rule = await ctx.services.rankAlerts.updateRule(principal, input.orgId, ruleId, {
    enabled: input.enabled,
    threshold: input.threshold ?? undefined,
  });
  return jsonOk(rule);
}

export async function handleAcknowledgeRankAlert(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const eventId = pathId(request, 3);
  const input = parseJsonBody(rankAlertActionRequest, await readJson(request));
  const event = await ctx.services.rankAlerts.acknowledge(principal, input.orgId, eventId);
  return jsonOk(event);
}

// --- Exports ----------------------------------------------------------------

export async function handleCreateRankExport(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createRankExportRequest, await readJson(request));
  const result = await ctx.services.rankExports.create(
    principal,
    input.orgId,
    input.trackingConfigId,
  );
  return jsonOk(result, { status: 201 });
}

export async function handleGetRankExport(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const exportId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const record = await ctx.services.rankExports.get(principal, orgId ?? '', exportId);
  return jsonOk({ export: record });
}

export async function handleDownloadRankExport(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const exportId = pathId(request, 3);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const { fileName, csv } = await ctx.services.rankExports.download(
    principal,
    orgId ?? '',
    exportId,
  );
  return new Response('\uFEFF' + csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

import { parseJsonBody, readJson, requirePrincipal, type ApiContext } from './handlers';
import { jsonOk } from './responses';
import {
  addBacklinkCompetitorRequest,
  createBacklinkAlertRuleRequest,
  createBacklinkConfigRequest,
  createBacklinkExportRequest,
  startBacklinkAnalysisRequest,
  updateBacklinkAlertRuleRequest,
  updateBacklinkCompetitorRequest,
  updateBacklinkConfigRequest,
  updateBacklinkOpportunityRequest,
} from './contracts';

/**
 * Backlink-analysis API handlers (Phase 6). Same conventions as Phases 2-5:
 * authenticate, resolve authorization inside the service layer, parse path
 * IDs from the URL (handlers are self-sufficient for direct invocation in
 * tests), never trust client-supplied org scoping.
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

// --- Configurations -----------------------------------------------------------

export async function handleCreateBacklinkConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createBacklinkConfigRequest, await readJson(request));
  const config = await ctx.services.backlinkConfigs.create(principal, {
    orgId: input.orgId,
    projectId: input.projectId,
    name: input.name,
    target: input.target,
    targetType: input.targetType,
    domainMatchingMode: input.domainMatchingMode ?? 'subdomain',
    includeSubdomains: input.includeSubdomains ?? true,
    includeIndirectLinks: input.includeIndirectLinks ?? true,
    backlinkStatusType: input.backlinkStatusType ?? 'live',
    frequency: input.frequency,
    maxBacklinks: input.maxBacklinks ?? 1000,
    maxReferringDomains: input.maxReferringDomains ?? 500,
    maxAnchors: input.maxAnchors ?? 500,
  });
  return jsonOk(config, { status: 201 });
}

export async function handleListBacklinkConfigs(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId');
  if (!orgId) return jsonOk({ items: [] });
  const projectId = params.get('projectId') ?? '';
  const items = await ctx.services.backlinkConfigs.list(principal, orgId, projectId);
  return jsonOk({ items });
}

export async function handleGetBacklinkConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const config = await ctx.services.backlinkConfigs.get(principal, orgId, pathId(request, 3));
  return jsonOk(config);
}

export async function handleUpdateBacklinkConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(updateBacklinkConfigRequest, await readJson(request));
  const { orgId, status, ...patch } = input;
  const config = await ctx.services.backlinkConfigs.update(
    principal,
    orgId,
    pathId(request, 3),
    patch,
  );
  if (status) {
    return jsonOk(
      await ctx.services.backlinkConfigs.setStatus(principal, orgId, pathId(request, 3), status),
    );
  }
  return jsonOk(config);
}

export async function handleDeleteBacklinkConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  await ctx.services.backlinkConfigs.delete(principal, orgId, pathId(request, 3));
  return jsonOk({ deleted: true });
}

// --- Analysis runs ------------------------------------------------------------

export async function handleStartBacklinkAnalysis(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(startBacklinkAnalysisRequest, await readJson(request));
  const result = await ctx.services.backlinkAnalysis.start(
    principal,
    input.orgId,
    pathId(request, 3),
    input.runType,
  );
  return jsonOk(result, { status: 202 });
}

export async function handleBacklinkOverview(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const overview = await ctx.services.backlinkAnalysis.overview(
    principal,
    orgId,
    pathId(request, 3),
  );
  return jsonOk(overview);
}

export async function handleBacklinkRuns(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const items = await ctx.services.backlinkQueries.listRuns(principal, orgId, pathId(request, 3));
  return jsonOk({ items });
}

export async function handleBacklinkHistory(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const [snapshots, provider] = await Promise.all([
    ctx.services.backlinkQueries.snapshotHistory(principal, orgId, pathId(request, 3)),
    ctx.services.backlinkQueries.providerHistory(principal, orgId, pathId(request, 3)),
  ]);
  return jsonOk({ snapshots, provider });
}

// --- Observations ---------------------------------------------------------------

export async function handleBacklinkLinks(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const status = params.get('status');
  const dofollowRaw = params.get('dofollow');
  const items = await ctx.services.backlinkQueries.links(principal, orgId, pathId(request, 3), {
    limit: intParam(params, 'limit'),
    offset: intParam(params, 'offset'),
    search: params.get('search') ?? undefined,
    status: status === 'new' || status === 'lost' || status === 'broken' ? status : undefined,
    dofollow: dofollowRaw === 'true' ? true : dofollowRaw === 'false' ? false : undefined,
    orderBy:
      params.get('orderBy') === 'rank' || params.get('orderBy') === 'spam'
        ? (params.get('orderBy') as 'rank' | 'spam')
        : 'observed',
  });
  return jsonOk(items);
}

export async function handleBacklinkReferringDomains(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const orderBy = params.get('orderBy');
  const items = await ctx.services.backlinkQueries.referringDomains(
    principal,
    orgId,
    pathId(request, 3),
    {
      limit: intParam(params, 'limit'),
      offset: intParam(params, 'offset'),
      search: params.get('search') ?? undefined,
      orderBy:
        orderBy === 'backlinks' || orderBy === 'observed' || orderBy === 'rank' ? orderBy : 'rank',
    },
  );
  return jsonOk(items);
}

export async function handleBacklinkAnchors(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const items = await ctx.services.backlinkQueries.listAnchors(
    principal,
    orgId,
    pathId(request, 3),
  );
  return jsonOk({ items });
}

// --- Competitors ------------------------------------------------------------------

export async function handleListBacklinkCompetitors(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const items = await ctx.services.backlinkCompetitors.list(principal, orgId, pathId(request, 3));
  return jsonOk({ items });
}

export async function handleAddBacklinkCompetitor(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(addBacklinkCompetitorRequest, await readJson(request));
  const competitor = await ctx.services.backlinkCompetitors.add(
    principal,
    input.orgId,
    pathId(request, 3),
    { domain: input.domain, classification: input.classification },
  );
  return jsonOk(competitor, { status: 201 });
}

export async function handleCompareBacklinkCompetitors(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const comparison = await ctx.services.backlinkCompetitors.compare(
    principal,
    orgId,
    pathId(request, 3),
  );
  return jsonOk({ items: comparison });
}

export async function handleUpdateBacklinkCompetitor(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(updateBacklinkCompetitorRequest, await readJson(request));
  const competitor = await ctx.services.backlinkCompetitors.setStatus(
    principal,
    input.orgId,
    pathId(request, 3),
    input.status,
  );
  return jsonOk(competitor);
}

export async function handleDeleteBacklinkCompetitor(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  await ctx.services.backlinkCompetitors.delete(principal, orgId, pathId(request, 3));
  return jsonOk({ deleted: true });
}

// --- Gaps and opportunities ------------------------------------------------------

export async function handleBacklinkGaps(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const items = await ctx.services.backlinkQueries.listGaps(principal, orgId, pathId(request, 3), {
    limit: intParam(params, 'limit'),
    offset: intParam(params, 'offset'),
  });
  return jsonOk(items);
}

export async function handleListBacklinkOpportunities(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const status = params.get('status');
  const items = await ctx.services.backlinkOpportunities.list(
    principal,
    orgId,
    pathId(request, 3),
    {
      limit: intParam(params, 'limit'),
      offset: intParam(params, 'offset'),
      status:
        status === 'new' ||
        status === 'reviewing' ||
        status === 'contacted' ||
        status === 'acquired' ||
        status === 'rejected' ||
        status === 'archived'
          ? status
          : undefined,
    },
  );
  return jsonOk(items);
}

export async function handleUpdateBacklinkOpportunity(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(updateBacklinkOpportunityRequest, await readJson(request));
  const { orgId, ...patch } = input;
  const opportunity = await ctx.services.backlinkOpportunities.update(
    principal,
    orgId,
    pathId(request, 3),
    patch,
  );
  return jsonOk(opportunity);
}

export async function handleDeleteBacklinkOpportunity(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  await ctx.services.backlinkOpportunities.delete(principal, orgId, pathId(request, 3));
  return jsonOk({ deleted: true });
}

// --- Alerts ---------------------------------------------------------------------

export async function handleListBacklinkAlertRules(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const items = await ctx.services.backlinkAlerts.listRules(principal, orgId, pathId(request, 3));
  return jsonOk({ items });
}

export async function handleCreateBacklinkAlertRule(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createBacklinkAlertRuleRequest, await readJson(request));
  const rule = await ctx.services.backlinkAlerts.createRule(
    principal,
    input.orgId,
    input.configId,
    { alertType: input.alertType, threshold: input.threshold },
  );
  return jsonOk(rule, { status: 201 });
}

export async function handleUpdateBacklinkAlertRule(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(updateBacklinkAlertRuleRequest, await readJson(request));
  const { orgId, ...patch } = input;
  await ctx.services.backlinkAlerts.updateRule(principal, orgId, pathId(request, 3), patch);
  return jsonOk({ updated: true });
}

export async function handleAcknowledgeBacklinkAlert(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(
    updateBacklinkAlertRuleRequest.pick({ orgId: true }),
    await readJson(request),
  );
  await ctx.services.backlinkAlerts.acknowledge(principal, input.orgId, pathId(request, 4));
  return jsonOk({ acknowledged: true });
}

// --- Exports ---------------------------------------------------------------------

export async function handleCreateBacklinkExport(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createBacklinkExportRequest, await readJson(request));
  const record = await ctx.services.backlinkExports.create(principal, input.orgId, {
    configId: input.configId,
    exportKind: input.exportKind,
  });
  return jsonOk({ id: record.id, fileName: record.fileName }, { status: 201 });
}

export async function handleGetBacklinkExport(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const download = await ctx.services.backlinkExports.download(
    principal,
    orgId,
    pathId(request, 3),
  );
  return new Response(download.csv, {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${download.fileName}"`,
    },
  });
}

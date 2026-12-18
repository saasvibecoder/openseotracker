import { parseJsonBody, readJson, requirePrincipal, type ApiContext } from './handlers';
import { jsonOk } from './responses';
import {
  addCompetitorRequest,
  competitorConfigStatusRequest,
  competitorDomainComparisonRequest,
  competitorHistoricalRequest,
  competitorKeywordCollectionRequest,
  competitorKeywordGapRequest,
  createCompetitorConfigRequest,
  createCompetitorExportRequest,
  discoverCompetitorsRequest,
  reviewDiscoveryResultRequest,
  updateCompetitorConfigRequest,
  updateCompetitorOpportunityRequest,
  updateCompetitorRequest,
} from './contracts';

/**
 * Competitor analysis API handlers (Phase 4). Same conventions as the Phase 2
 * and 3 handlers: authenticate, resolve org/project authorization inside the
 * service layer, parse path IDs from the URL, never trust client-supplied
 * org scoping beyond the Zod-validated shape.
 */

function pathId(request: Request, position: number): string {
  const segments = new URL(request.url).pathname.split('/').filter(Boolean);
  return segments[position] ?? '';
}

// --- Configurations ---------------------------------------------------------

export async function handleCreateCompetitorConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createCompetitorConfigRequest, await readJson(request));
  const config = await ctx.services.competitorConfigs.create(principal, input.orgId, input);
  return jsonOk(config, { status: 201 });
}

export async function handleListCompetitorConfigs(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId');
  if (!orgId) return jsonOk({ items: [] });
  const projectId = params.get('projectId') ?? undefined;
  const items = await ctx.services.competitorConfigs.list(principal, orgId, projectId);
  return jsonOk({ items });
}

export async function handleGetCompetitorConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const config = await ctx.services.competitorConfigs.get(principal, orgId ?? '', configId);
  return jsonOk(config);
}

export async function handleUpdateCompetitorConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const input = parseJsonBody(updateCompetitorConfigRequest, await readJson(request));
  const { orgId: _orgId, ...patch } = input;
  const config = await ctx.services.competitorConfigs.update(
    principal,
    orgId ?? '',
    configId,
    patch,
  );
  return jsonOk(config);
}

export async function handleSetCompetitorConfigStatus(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const input = parseJsonBody(competitorConfigStatusRequest, await readJson(request));
  const config = await ctx.services.competitorConfigs.setStatus(
    principal,
    orgId ?? '',
    configId,
    input.status,
  );
  return jsonOk(config);
}

export async function handleDeleteCompetitorConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  await ctx.services.competitorConfigs.delete(principal, orgId ?? '', configId);
  return jsonOk({ ok: true });
}

// --- Async analyses (run + queue job; status via runs endpoint) -------------

export async function handleStartCompetitorDiscovery(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  parseJsonBody(discoverCompetitorsRequest, await readJson(request));
  const { run } = await ctx.services.competitorLauncher.startDiscovery(
    principal,
    orgId ?? '',
    configId,
  );
  return jsonOk({ run }, { status: 202 });
}

export async function handleListCompetitorDiscoveries(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const items = await ctx.services.competitorRuns.listDiscoveries(principal, orgId ?? '', configId);
  return jsonOk({ items });
}

export async function handleListDiscoveryResults(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const discoveryRunId = pathId(request, 3);
  const items = await ctx.services.competitorRuns.listDiscoveryResults(
    principal,
    orgId ?? '',
    discoveryRunId,
  );
  return jsonOk({ items });
}

export async function handleReviewDiscoveryResult(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const resultId = pathId(request, 5);
  const input = parseJsonBody(reviewDiscoveryResultRequest, await readJson(request));
  const outcome = await ctx.services.competitorDomains.reviewDiscovery(
    principal,
    orgId ?? '',
    configId,
    resultId,
    input.relevance,
  );
  return jsonOk(outcome);
}

export async function handleStartDomainComparison(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const input = parseJsonBody(competitorDomainComparisonRequest, await readJson(request));
  const { run } = await ctx.services.competitorLauncher.startDomainOverview(
    principal,
    orgId ?? '',
    configId,
    { competitorIds: input.competitorIds, forceRefresh: input.forceRefresh },
  );
  return jsonOk({ run }, { status: 202 });
}

export async function handleStartKeywordCollection(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const input = parseJsonBody(competitorKeywordCollectionRequest, await readJson(request));
  const { run } = await ctx.services.competitorLauncher.startKeywordCollection(
    principal,
    orgId ?? '',
    configId,
    { domain: input.domain },
  );
  return jsonOk({ run }, { status: 202 });
}

export async function handleStartKeywordGap(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const input = parseJsonBody(competitorKeywordGapRequest, await readJson(request));
  const { run } = await ctx.services.competitorLauncher.startKeywordGap(
    principal,
    orgId ?? '',
    configId,
    { competitorIds: input.competitorIds, collectMissing: input.collectMissing },
  );
  return jsonOk({ run }, { status: 202 });
}

export async function handleStartHistorical(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const input = parseJsonBody(competitorHistoricalRequest, await readJson(request));
  const { run } = await ctx.services.competitorLauncher.startHistorical(
    principal,
    orgId ?? '',
    configId,
    { competitorIds: input.competitorIds },
  );
  return jsonOk({ run }, { status: 202 });
}

// --- Competitor registry ----------------------------------------------------

export async function handleListCompetitors(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const items = await ctx.services.competitorDomains.list(principal, orgId ?? '', configId);
  return jsonOk({ items });
}

export async function handleAddCompetitor(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const input = parseJsonBody(addCompetitorRequest, await readJson(request));
  const competitor = await ctx.services.competitorDomains.addManual(
    principal,
    orgId ?? '',
    configId,
    {
      domain: input.domain,
      displayName: input.displayName ?? undefined,
      competitorType: input.competitorType,
    },
  );
  return jsonOk(competitor, { status: 201 });
}

export async function handleUpdateCompetitor(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const competitorId = pathId(request, 3);
  const input = parseJsonBody(updateCompetitorRequest, await readJson(request));
  const { orgId: _orgId, ...patch } = input;
  const competitor = await ctx.services.competitorDomains.update(
    principal,
    orgId ?? '',
    competitorId,
    patch,
  );
  return jsonOk(competitor);
}

export async function handleDeleteCompetitor(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const competitorId = pathId(request, 3);
  await ctx.services.competitorDomains.remove(principal, orgId ?? '', competitorId);
  return jsonOk({ ok: true });
}

// --- Runs / opportunities / exports -----------------------------------------

export async function handleGetCompetitorOverview(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const items = await ctx.services.competitorRuns.overview(principal, orgId ?? '', configId);
  return jsonOk({ items });
}

export async function handleGetCompetitorGaps(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const items = await ctx.services.competitorRuns.latestGaps(principal, orgId ?? '', configId);
  return jsonOk({ items });
}

export async function handleListCompetitorRuns(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const items = await ctx.services.competitorRuns.listByConfig(principal, orgId ?? '', configId);
  return jsonOk({ items });
}

export async function handleGetCompetitorRun(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const runId = pathId(request, 3);
  const run = await ctx.services.competitorRuns.get(principal, orgId ?? '', runId);
  return jsonOk(run);
}

export async function handleListCompetitorOpportunities(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId');
  const configId = pathId(request, 3);
  const items = await ctx.services.competitorOpportunities.list(principal, orgId ?? '', configId, {
    status: params.get('status') ?? undefined,
    opportunityType: params.get('opportunityType') ?? undefined,
  });
  return jsonOk({ items });
}

export async function handleUpdateCompetitorOpportunity(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const opportunityId = pathId(request, 3);
  const input = parseJsonBody(updateCompetitorOpportunityRequest, await readJson(request));
  const { orgId: _orgId, ...patch } = input;
  const opportunity = await ctx.services.competitorOpportunities.update(
    principal,
    orgId ?? '',
    opportunityId,
    {
      status: patch.status,
      priority: patch.priority ?? undefined,
      notes: patch.notes ?? undefined,
    },
  );
  return jsonOk(opportunity);
}

export async function handleCreateCompetitorExport(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const configId = pathId(request, 3);
  const input = parseJsonBody(createCompetitorExportRequest, await readJson(request));
  const { export: record, run } = await ctx.services.competitorLauncher.startExport(
    principal,
    orgId ?? '',
    configId,
    { exportType: input.exportType, analysisRunId: input.analysisRunId ?? undefined },
  );
  return jsonOk({ export: record, run }, { status: 202 });
}

export async function handleGetCompetitorExport(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const exportId = pathId(request, 3);
  const { fileName, csv } = await ctx.services.competitorExportDownload.download(
    principal,
    orgId ?? '',
    exportId,
  );
  return jsonOk({ fileName, rowCount: csv.split('\r\n').length - 2 });
}

export async function handleDownloadCompetitorExport(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const exportId = pathId(request, 3);
  const { fileName, csv } = await ctx.services.competitorExportDownload.download(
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

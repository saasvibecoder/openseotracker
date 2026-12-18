import { parseJsonBody, readJson, requirePrincipal, type ApiContext } from './handlers';
import { jsonOk } from './responses';
import {
  createResearchExportRequest,
  providerTestRequest,
  runKeywordMetricsRequest,
  runKeywordSuggestionsRequest,
  runSerpResearchRequest,
} from './contracts';
import { requireAdmin } from '@/server/application/keyword-research-service';

/**
 * Keyword research API handlers (Phase 2). Every handler authenticates the
 * principal, resolves org/project authorization inside the service layer, and
 * never trusts client-supplied org scoping beyond the Zod-validated shape.
 */

export async function handleKeywordSuggestions(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(runKeywordSuggestionsRequest, await readJson(request));
  const result = await withResearchQuota(
    ctx,
    input.orgId,
    `${input.keyword}:${input.locationCode}`,
    () => ctx.services.keywordResearch.runSuggestions(principal, input),
  );
  return jsonOk(result);
}

export async function handleKeywordMetrics(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(runKeywordMetricsRequest, await readJson(request));
  const result = await withResearchQuota(
    ctx,
    input.orgId,
    `metrics:${input.keywords.join('|')}:${input.locationCode}`,
    () => ctx.services.keywordResearch.runMetrics(principal, input),
  );
  return jsonOk(result);
}

export async function handleSerpResearch(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(runSerpResearchRequest, await readJson(request));
  const result = await withResearchQuota(
    ctx,
    input.orgId,
    `serp:${input.keyword}:${input.locationCode}`,
    () => ctx.services.keywordResearch.runSerp(principal, input),
  );
  return jsonOk(result);
}

export async function handleResearchHistory(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId');
  if (!orgId) return jsonOk({ items: [], total: 0, page: 1, pageSize: 20 });
  const type = params.get('type');
  const page = Number(params.get('page') ?? '1') || 1;
  const pageSize = Number(params.get('pageSize') ?? '20') || 20;
  const from = params.get('from');
  const to = params.get('to');
  const result = await ctx.services.researchHistory.list(principal, orgId, {
    researchType:
      type === 'suggestions' || type === 'metrics' || type === 'serp' ? type : undefined,
    projectId: params.get('projectId') ?? undefined,
    createdAfter: from ? Number(from) || undefined : undefined,
    createdBefore: to ? Number(to) || undefined : undefined,
    page,
    pageSize,
  });
  return jsonOk(result);
}

function pathId(request: Request, position: number): string {
  const segments = new URL(request.url).pathname.split('/').filter(Boolean);
  return segments[position] ?? '';
}

export async function handleResearchHistoryItem(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const researchId = pathId(request, 3);
  if (!orgId || !researchId) return jsonOk({ research: null, results: [], serp: null });
  const result = await ctx.services.researchHistory.get(principal, orgId, researchId);
  return jsonOk(result);
}

export async function handleProviderUsage(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId');
  if (!orgId)
    return jsonOk({
      totalRequests: 0,
      successCount: 0,
      errorCount: 0,
      keywordsResearched: 0,
      totalCost: null,
      byEndpoint: [],
      byProject: [],
    });
  const since = params.get('since');
  const result = await ctx.services.providerUsage.summary(principal, orgId, {
    projectId: params.get('projectId') ?? undefined,
    since: since ? Number(since) || undefined : undefined,
  });
  return jsonOk(result);
}

export async function handleCreateExport(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createResearchExportRequest, await readJson(request));
  const result = await ctx.services.keywordExport.create(principal, input.orgId, input.researchId);
  return jsonOk(result, { status: 201 });
}

export async function handleGetExport(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const exportId = pathId(request, 3);
  if (!orgId || !exportId) return jsonOk({ export: null });
  const record = await ctx.services.keywordExport.get(principal, orgId, exportId);
  return jsonOk({ export: record });
}

export async function handleDownloadExport(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  const exportId = pathId(request, 3);
  if (!orgId || !exportId) return jsonOk({ export: null });
  const { fileName, csv } = await ctx.services.keywordExport.download(principal, orgId, exportId);
  return new Response('\uFEFF' + csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${fileName}"`,
      'Cache-Control': 'private, no-store',
    },
  });
}

export async function handleDataForSeoTest(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(providerTestRequest, await readJson(request));
  requireAdmin(principal, input.orgId);
  const provider = ctx.services.providerTest;
  if (!provider) {
    return jsonOk({
      ok: false,
      provider: 'dataforseo',
      errorCode: null,
      message:
        'DataForSEO is not configured on this deployment. Set DATAFORSEO_LOGIN and DATAFORSEO_PASSWORD.',
      durationMs: 0,
    });
  }
  return jsonOk(await provider.validateConnection());
}

/**
 * Server-side quota enforcement for keyword research (Phase 8). The org's
 * plan allowance is checked atomically before the provider call; failed
 * operations release the reservation so users are never charged for requests
 * that did not succeed.
 */
async function withResearchQuota<T>(
  ctx: ApiContext,
  orgId: string,
  operationKey: string,
  operation: () => Promise<T>,
): Promise<T> {
  const quota = ctx.services.usage;
  if (!quota) return operation();
  const minute = Math.floor(Date.now() / 60_000);
  const reservation = await quota.reserve(orgId, 'keyword_research_requests', 1, {
    idempotencyKey: `kw-research:quota:${orgId}:${operationKey}:${minute}`,
  });
  try {
    const result = await operation();
    await quota.commit(orgId, reservation);
    return result;
  } catch (error) {
    await quota.release(orgId, reservation);
    throw error;
  }
}

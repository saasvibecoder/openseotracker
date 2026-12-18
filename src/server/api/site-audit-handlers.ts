import { parseJsonBody, readJson, requirePrincipal, type ApiContext } from './handlers';
import { jsonOk } from './responses';
import {
  createSiteAuditConfigRequest,
  createSiteAuditExportRequest,
  siteAuditIssueUpdateRequest,
  startSiteAuditRequest,
  updateSiteAuditConfigRequest,
} from './contracts';
import type { SiteAuditExecutorDeps } from '@/server/application/site-audit-jobs';
import { NotFoundError } from '@/server/domain/errors';

/**
 * Site-audit API handlers (Phase 5). Same conventions as Phases 2-4:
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

export async function handleCreateSiteAuditConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createSiteAuditConfigRequest, await readJson(request));
  const config = await ctx.services.siteAuditConfigs.create(principal, input);
  return jsonOk(config, { status: 201 });
}

export async function handleListSiteAuditConfigs(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId');
  if (!orgId) return jsonOk({ items: [] });
  const projectId = params.get('projectId') ?? undefined;
  const items = await ctx.services.siteAuditConfigs.list(principal, orgId, projectId);
  return jsonOk({ items });
}

export async function handleGetSiteAuditConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const config = await ctx.services.siteAuditConfigs.get(principal, orgId, pathId(request, 3));
  return jsonOk(config);
}

export async function handleUpdateSiteAuditConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(updateSiteAuditConfigRequest, await readJson(request));
  const { orgId, ...patch } = input;
  const config = await ctx.services.siteAuditConfigs.update(
    principal,
    orgId,
    pathId(request, 3),
    patch,
  );
  return jsonOk(config);
}

export async function handleDeleteSiteAuditConfig(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const result = await ctx.services.siteAuditConfigs.delete(principal, orgId, pathId(request, 3));
  return jsonOk(result);
}

// --- Runs -----------------------------------------------------------------------

export async function handleStartSiteAudit(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(startSiteAuditRequest, await readJson(request));
  const result = await ctx.services.siteAuditRuns.start(principal, input.orgId, pathId(request, 2));
  return jsonOk(result, { status: 202 });
}

export async function handleCancelSiteAudit(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const run = await ctx.services.siteAuditRuns.cancel(principal, orgId, pathId(request, 2));
  return jsonOk(run);
}

export async function handleSiteAuditStatus(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId') ?? '';
  const status = await ctx.services.siteAuditRuns.status(principal, orgId, pathId(request, 2));
  return jsonOk(status);
}

export async function handleListSiteAuditRuns(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const runs = await ctx.services.siteAuditRuns.listRuns(principal, orgId, pathId(request, 3));
  return jsonOk({ items: runs });
}

// --- Observations -----------------------------------------------------------------

export async function handleSiteAuditPages(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const projectId = params.get('projectId') ?? '';
  const status = params.get('status');
  const items = await ctx.services.siteAuditQueries.pages(
    principal,
    orgId,
    projectId,
    pathId(request, 2),
    {
      limit: intParam(params, 'limit'),
      offset: intParam(params, 'offset'),
      status: status === 'crawled' || status === 'uncrawled' ? status : undefined,
    },
  );
  return jsonOk({ items });
}

export async function handleSiteAuditIssues(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const projectId = params.get('projectId') ?? '';
  const items = await ctx.services.siteAuditQueries.issues(
    principal,
    orgId,
    projectId,
    pathId(request, 2),
    {
      limit: intParam(params, 'limit'),
      offset: intParam(params, 'offset'),
      severity: params.get('severity') ?? undefined,
      category: params.get('category') ?? undefined,
      status: params.get('status') ?? undefined,
    },
  );
  return jsonOk({ items });
}

export async function handleSiteAuditLinks(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const projectId = params.get('projectId') ?? '';
  const type = params.get('type');
  const items = await ctx.services.siteAuditQueries.links(
    principal,
    orgId,
    projectId,
    pathId(request, 2),
    {
      limit: intParam(params, 'limit'),
      offset: intParam(params, 'offset'),
      type: type === 'internal' || type === 'external' ? type : undefined,
    },
  );
  return jsonOk({ items });
}

export async function handleSiteAuditSitemaps(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const projectId = params.get('projectId') ?? '';
  const items = await ctx.services.siteAuditQueries.sitemaps(
    principal,
    orgId,
    projectId,
    pathId(request, 2),
  );
  return jsonOk({ items });
}

export async function handleSiteAuditOverview(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const projectId = params.get('projectId') ?? '';
  const overview = await ctx.services.siteAuditQueries.overview(
    principal,
    orgId,
    projectId,
    pathId(request, 2),
  );
  return jsonOk(overview);
}

export async function handleSiteAuditHistory(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const projectId = params.get('projectId') ?? '';
  const history = await ctx.services.siteAuditQueries.history(
    principal,
    orgId,
    projectId,
    pathId(request, 2),
  );
  return jsonOk(history);
}

export async function handleUpdateSiteAuditIssue(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(siteAuditIssueUpdateRequest, await readJson(request));
  const { orgId, projectId, ...patch } = input;
  if (!projectId) throw new NotFoundError('Project context required');
  await ctx.services.siteAuditQueries.authorize(principal, orgId, projectId);
  const issue = await ctx.services.siteAuditIssues.update(
    principal,
    orgId,
    pathId(request, 3),
    patch,
  );
  return jsonOk(issue);
}

// --- Reports and exports ------------------------------------------------------------

export async function handleCreateSiteAuditExport(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createSiteAuditExportRequest, await readJson(request));
  await ctx.services.siteAuditQueries.authorize(principal, input.orgId, input.projectId);
  const report = await ctx.services.siteAuditReports.createReport(
    input.orgId,
    input.projectId,
    pathId(request, 2),
    input.format,
  );
  return jsonOk(report, { status: 202 });
}

export async function handleDownloadSiteAuditExport(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const params = new URL(request.url).searchParams;
  const orgId = params.get('orgId') ?? '';
  const projectId = params.get('projectId') ?? '';
  await ctx.services.siteAuditQueries.authorize(principal, orgId, projectId);
  const download = await ctx.services.siteAuditReports.download(
    principal,
    orgId,
    projectId,
    pathId(request, 3),
    ctx.services.siteAuditExecutorDeps as SiteAuditExecutorDeps | null,
  );
  const contentType =
    download.format === 'pdf'
      ? 'application/pdf'
      : download.format === 'json'
        ? 'application/json'
        : 'text/csv; charset=utf-8';
  const body: BodyInit =
    typeof download.body === 'string' ? download.body : new Uint8Array(download.body);
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': contentType,
      'content-disposition': `attachment; filename="site-audit-${download.reportId}.${download.format === 'pdf' ? 'pdf' : download.format === 'json' ? 'json' : 'csv'}"`,
    },
  });
}

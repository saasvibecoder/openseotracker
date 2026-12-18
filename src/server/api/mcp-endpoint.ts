import type { ApiContext } from './handlers';
import { readJson } from './handlers';
import { jsonError, jsonOk } from './responses';

/**
 * MCP JSON-RPC endpoint (POST /api/mcp). Authenticated with an MCP bearer
 * token (not a session cookie) so external AI clients — Claude Desktop,
 * Cursor, etc. — can call the read-only tool registry. Registered with
 * `auth: 'none'` in the router: this handler performs its own authentication
 * because the standard session middleware does not apply.
 */
export async function handleMcpEndpoint(request: Request, ctx: ApiContext): Promise<Response> {
  let body: unknown;
  try {
    body = await readJson(request);
  } catch {
    return jsonError('bad_request', 'Request body must be valid JSON');
  }
  try {
    const { principal } = await ctx.services.mcp.authenticate(request.headers.get('authorization'));
    const result = await ctx.services.mcp.handleRpc(
      {
        projects: ctx.services.projects,
        rankConfigs: ctx.services.rankConfigs,
        rankAnalytics: ctx.services.rankAnalytics,
        backlinkConfigs: ctx.services.backlinkConfigs,
        backlinkAnalysis: ctx.services.backlinkAnalysis,
        siteAuditConfigs: ctx.services.siteAuditConfigs,
        siteAuditQueries: ctx.services.siteAuditQueries,
        aiVisibilityConfigs: ctx.services.aiVisibilityConfigs,
        aiVisibilityAnalytics: ctx.services.aiVisibilityAnalytics,
        keywordResearch: ctx.services.researchHistory,
      },
      principal,
      body,
    );
    return jsonOk(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'MCP request failed';
    return jsonError('unauthorized', message);
  }
}

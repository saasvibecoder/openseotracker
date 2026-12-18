import type { Principal } from '@/server/domain/principal';
import { assertCan } from '@/server/domain/authorization';
import { NotFoundError, UnauthorizedError, ValidationError } from '@/server/domain/errors';
import { hashSessionToken } from '@/server/security/crypto';
import {
  executeAssistantTool,
  ASSISTANT_TOOLS,
  MCP_TOOL_NAMES,
  type AssistantToolDeps,
} from '@/server/assistant/tools';
import type {
  McpApiKeyRepository,
  AiVisibilityRunRepository,
} from '@/server/infrastructure/db/ai-repository';
import type { McpApiKey } from '@/db/schema';

/**
 * MCP integration (Phase 7, Doc/AI-INTEGRATION.md §5).
 *
 * JSON-RPC 2.0 over HTTP at POST /api/mcp. External AI clients authenticate
 * with an org-scoped bearer token (SHA-256 hashed at rest, shown once at
 * creation). Tools are the read-only assistant registry; external clients
 * never receive database credentials or unrestricted backend access.
 */

export interface McpKeyCreated {
  key: McpApiKey;
  /** Full token — returned exactly once, at creation. */
  token: string;
}

export class McpService {
  constructor(
    private readonly keys: McpApiKeyRepository,
    private readonly runs: AiVisibilityRunRepository,
  ) {}

  async createKey(
    principal: Principal,
    input: { orgId: string; name: string; projectId?: string | null | undefined },
  ): Promise<McpKeyCreated> {
    assertCan(principal, input.orgId, 'project:create');
    const token = `mcp_${crypto.randomUUID().replace(/-/g, '')}${crypto.randomUUID().replace(/-/g, '')}`;
    const key = await this.keys.create({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      projectId: input.projectId ?? null,
      userId: principal.userId,
      name: input.name.trim() || 'MCP key',
      tokenHash: await hashSessionToken(token),
      tokenPreview: `${token.slice(0, 8)}…${token.slice(-4)}`,
    });
    return { key, token };
  }

  async listKeys(principal: Principal, orgId: string): Promise<McpApiKey[]> {
    assertCan(principal, orgId, 'project:read');
    return this.keys.listByOrg(orgId);
  }

  async revokeKey(principal: Principal, orgId: string, id: string): Promise<void> {
    assertCan(principal, orgId, 'project:create');
    const revoked = await this.keys.revoke(id, orgId);
    if (!revoked) throw new NotFoundError('MCP key not found');
  }

  /** Bearer-token authentication for the /api/mcp endpoint. */
  async authenticate(
    authorizationHeader: string | null,
  ): Promise<{ principal: Principal; key: McpApiKey }> {
    const token = authorizationHeader?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!token) throw new UnauthorizedError('MCP bearer token required');
    const hash = await hashSessionToken(token);
    const key = await this.keys.findActiveByTokenHash(hash);
    if (!key) throw new UnauthorizedError('Invalid MCP token');
    await this.keys.markUsed(key.id);
    // MCP tokens act as their owner, scoped to the key's organization.
    const principal: Principal = {
      userId: key.userId,
      email: 'mcp@openseotracker.local',
      name: `MCP: ${key.name}`,
      sessionId: key.id,
      membership: { orgId: key.orgId, role: 'member' },
    };
    return { principal, key };
  }

  /** JSON-RPC 2.0 method dispatch (initialize / tools/list / tools/call / ping). */
  async handleRpc(
    deps: AssistantToolDeps,
    principal: Principal,
    body: unknown,
  ): Promise<Record<string, unknown>> {
    const rpc = body as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
    if (rpc.jsonrpc !== '2.0' || typeof rpc.method !== 'string') {
      return rpcError(rpc.id ?? null, -32600, 'Invalid Request');
    }
    const id = rpc.id ?? null;
    const params = (rpc.params ?? {}) as Record<string, unknown>;
    try {
      switch (rpc.method) {
        case 'initialize':
          return {
            jsonrpc: '2.0',
            id,
            result: {
              protocolVersion: '2024-11-05',
              capabilities: { tools: { listChanged: false } },
              serverInfo: { name: 'openseotracker', version: '1.0.0' },
            },
          };
        case 'ping':
          return { jsonrpc: '2.0', id, result: {} };
        case 'tools/list':
          return {
            jsonrpc: '2.0',
            id,
            result: {
              tools: [
                ...ASSISTANT_TOOLS.map((tool) => ({
                  name: tool.name,
                  description: tool.description,
                  inputSchema: {
                    type: 'object',
                    properties: Object.fromEntries(
                      Object.entries(tool.parameters).map(([key, spec]) => [
                        key,
                        { type: spec.type, description: spec.description },
                      ]),
                    ),
                    required: Object.entries(tool.parameters)
                      .filter(([, spec]) => spec.required)
                      .map(([key]) => key),
                  },
                })),
                {
                  name: 'get_latest_visibility_run',
                  description: 'Latest AI-visibility run record for one configuration.',
                  inputSchema: {
                    type: 'object',
                    properties: { configId: { type: 'string' } },
                    required: ['configId'],
                  },
                },
              ],
            },
          };
        case 'tools/call': {
          const name = typeof params.name === 'string' ? params.name : null;
          if (!name) return rpcError(id, -32602, 'Missing tool name');
          const args = (params.arguments ?? {}) as Record<string, unknown>;
          const result = await callTool(deps, this.runs, principal, name, args);
          return {
            jsonrpc: '2.0',
            id,
            result: {
              content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
              structuredContent: result,
            },
          };
        }
        default:
          return rpcError(id, -32601, `Method not found: ${rpc.method}`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Tool execution failed';
      return rpcError(id, -32000, message);
    }
  }
}

async function callTool(
  deps: AssistantToolDeps,
  runs: AiVisibilityRunRepository,
  principal: Principal,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (name === 'get_visibility_history') {
    const configId = typeof args.configId === 'string' ? args.configId : null;
    if (!configId) throw new ValidationError('configId is required');
    return deps.aiVisibilityAnalytics.history(principal, principal.membership!.orgId, configId);
  }
  if (name === 'get_latest_visibility_run') {
    const configId = typeof args.configId === 'string' ? args.configId : null;
    if (!configId) throw new ValidationError('configId is required');
    const runRows = await runs.listByConfig(configId, 1);
    return runRows[0] ?? null;
  }
  if (!MCP_TOOL_NAMES.includes(name)) {
    throw new NotFoundError(`Unknown tool: ${name}`);
  }
  return executeAssistantTool(deps, principal, name, args);
}

function rpcError(id: unknown, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

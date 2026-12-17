import type { ApiContext } from './handlers';
import {
  handleCreateExampleJob,
  handleListAuditEvents,
  handleLogin,
  handleLogout,
  handleMe,
  handleRecordAuditEvent,
  handleRegister,
  mapDomainError,
} from './handlers';
import { jsonError } from './responses';
import type { Logger } from '@/server/logging';

/**
 * API router. Routes are matched by method + path; unmatched routes return
 * the standard 404 envelope. Every handler error is mapped through
 * `mapDomainError`; unexpected errors become a 500 without leaking internals.
 */

type Handler = (request: Request, ctx: ApiContext) => Promise<Response>;

const ROUTES: {
  method: string;
  path: string;
  handler: Handler;
  auth: 'required' | 'optional' | 'none';
}[] = [
  { method: 'POST', path: '/api/auth/register', handler: handleRegister, auth: 'none' },
  { method: 'POST', path: '/api/auth/login', handler: handleLogin, auth: 'none' },
  { method: 'POST', path: '/api/auth/logout', handler: handleLogout, auth: 'optional' },
  { method: 'GET', path: '/api/me', handler: handleMe, auth: 'required' },
  { method: 'POST', path: '/api/audit-events', handler: handleRecordAuditEvent, auth: 'required' },
  { method: 'GET', path: '/api/audit-events', handler: handleListAuditEvents, auth: 'required' },
  { method: 'POST', path: '/api/jobs/example', handler: handleCreateExampleJob, auth: 'required' },
];

export async function routeApiRequest(
  request: Request,
  ctx: ApiContext,
  logger: Logger,
): Promise<Response> {
  const url = new URL(request.url);
  const match = ROUTES.find((r) => r.method === request.method && r.path === url.pathname);

  if (!match) {
    return jsonError('not_found', 'Unknown API route');
  }
  if (match.auth === 'required' && !ctx.principal) {
    return jsonError('unauthorized', 'Authentication required');
  }

  try {
    return await match.handler(request, ctx);
  } catch (error) {
    try {
      return mapDomainError(error);
    } catch {
      logger.error('unhandled API error', {
        method: request.method,
        path: url.pathname,
        error: error instanceof Error ? error.message : String(error),
      });
      return jsonError('internal_error', 'An unexpected error occurred');
    }
  }
}

import type { APIRoute } from 'astro';
import { getEnv } from '@/lib/runtime';
import { buildServices } from '@/server/composition';
import { routeApiRequest } from '@/server/api/router';
import type { ApiContext } from '@/server/api/handlers';
import { Logger } from '@/server/logging';
import { AuthService } from '@/server/application/auth-service';
import { SESSION_COOKIE } from '@/lib/auth/cookies';

/**
 * Single entrypoint for all /api/* routes. Astro forwards every unmatched
 * /api path here; the router owns dispatch, validation, and error mapping.
 *
 * The principal is resolved server-side from the session cookie — client-side
 * state is never trusted for authorization.
 */

export const prerender = false;

export const ALL: APIRoute = async (context) => {
  const env = getEnv();
  const logger = new Logger(env.LOG_LEVEL as 'debug' | 'info' | 'warn' | 'error', { route: 'api' });
  const services = buildServices(env, env.JOBS_QUEUE);

  const token = context.cookies.get(SESSION_COOKIE)?.value ?? null;
  const url = new URL(context.request.url);
  const orgId = url.searchParams.get('orgId') ?? context.request.headers.get('x-org-id');

  const principal = token ? await services.auth.resolveSession(token, orgId) : null;

  const ctx: ApiContext = {
    env,
    services,
    principal,
    ip: context.request.headers.get('cf-connecting-ip'),
  };

  return routeApiRequest(context.request, ctx, logger);
};

export const GET = ALL;
export const POST = ALL;
export const PATCH = ALL;
export const PUT = ALL;
export const DELETE = ALL;

export { AuthService };

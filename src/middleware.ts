import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE } from '@/lib/auth/cookies';
import { getEnv } from '@/lib/runtime';
import { buildServices } from '@/server/composition';
import type { Principal } from '@/server/domain/principal';

/**
 * Route protection, server-side session validation, and security headers.
 *
 * The principal is resolved from the session cookie on every request and
 * attached to `context.locals` — client-side state is never trusted for
 * authorization. Org-scoped requests additionally resolve the caller's
 * membership (from `?orgId=` or the `x-org-id` header) so every downstream
 * check (`hasRole`, tenant scoping) is server-side.
 *
 * /api/* is same-origin only: cross-origin requests carrying an `Origin`
 * header are rejected before any handler runs (see Doc/SECURITY.md).
 */

const PROTECTED_PREFIXES = ['/dashboard'];
const AUTH_ROUTES = ['/login', '/register'];

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

function isProtected(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function isAllowedOrigin(origin: string, requestUrl: URL, production: boolean): boolean {
  const allowed = [requestUrl.origin];
  if (!production) {
    allowed.push('http://localhost:4321', 'http://127.0.0.1:4321');
  }
  return allowed.includes(origin);
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { url, request } = context;

  if (url.pathname.startsWith('/api/')) {
    const origin = request.headers.get('origin');
    const env = getEnv();
    if (origin && !isAllowedOrigin(origin, url, env.APP_ENV === 'production')) {
      return new Response(
        JSON.stringify({ error: { code: 'forbidden', message: 'Cross-origin request rejected' } }),
        {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        },
      );
    }
  }

  const token = context.cookies.get(SESSION_COOKIE)?.value ?? null;

  let principal: Principal | null = null;
  if (token) {
    const env = getEnv();
    const services = buildServices(env, env.JOBS_QUEUE);
    const orgId =
      context.url.searchParams.get('orgId') ?? context.request.headers.get('x-org-id') ?? null;
    principal = await services.auth.resolveSession(token, orgId);
  }

  context.locals.principal = principal;

  const { redirect } = context;
  if (isProtected(url.pathname) && !principal) {
    const next_ = encodeURIComponent(url.pathname + url.search);
    return redirect(`/login?next=${next_}`);
  }

  if (principal && AUTH_ROUTES.includes(url.pathname)) {
    return redirect('/dashboard');
  }

  const response = await next();
  for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
    response.headers.set(header, value);
  }
  return response;
});

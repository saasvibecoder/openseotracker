import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE } from '@/lib/auth/cookies';
import { getEnv } from '@/lib/runtime';
import { buildServices } from '@/server/composition';
import type { Principal } from '@/server/domain/principal';

/**
 * Route protection and server-side session validation.
 *
 * The principal is resolved from the session cookie on every request and
 * attached to `context.locals` — client-side state is never trusted for
 * authorization. Org-scoped requests additionally resolve the caller's
 * membership (from `?orgId=` or the `x-org-id` header) so every downstream
 * check (`hasRole`, tenant scoping) is server-side.
 */

const PROTECTED_PREFIXES = ['/dashboard'];
const AUTH_ROUTES = ['/login', '/register'];

function isProtected(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export const onRequest = defineMiddleware(async (context, next) => {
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

  const { url, redirect } = context;
  if (isProtected(url.pathname) && !principal) {
    const next_ = encodeURIComponent(url.pathname + url.search);
    return redirect(`/login?next=${next_}`);
  }

  if (principal && AUTH_ROUTES.includes(url.pathname)) {
    return redirect('/dashboard');
  }

  return next();
});

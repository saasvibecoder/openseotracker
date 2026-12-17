import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE } from '@/lib/auth/cookies';

/**
 * Route protection foundation.
 *
 * Stage 2: gates routes on session-cookie presence so unauthenticated users
 * never reach app pages. Stage 6 replaces the presence check with real
 * session validation against D1 and attaches the resolved user/membership
 * to `context.locals`. Authorization decisions stay server-side.
 */

const PROTECTED_PREFIXES = ['/dashboard'];
const AUTH_ROUTES = ['/login', '/register'];

function isProtected(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export const onRequest = defineMiddleware((context, next) => {
  const { url, cookies, redirect } = context;
  const hasSessionCookie = Boolean(cookies.get(SESSION_COOKIE)?.value);

  if (isProtected(url.pathname) && !hasSessionCookie) {
    const next_ = encodeURIComponent(url.pathname + url.search);
    return redirect(`/login?next=${next_}`);
  }

  if (hasSessionCookie && AUTH_ROUTES.includes(url.pathname)) {
    return redirect('/dashboard');
  }

  return next();
});

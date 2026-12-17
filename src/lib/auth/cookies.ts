/**
 * Session cookie conventions shared by middleware, API routes, and pages.
 * The session token itself is an opaque random string stored (hashed) in D1;
 * see src/server/security for issuance and validation (Stage 6).
 */

export const SESSION_COOKIE = 'ost_session';

export const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

export interface SessionCookieOptions {
  token: string;
  maxAgeSeconds?: number;
  secure?: boolean;
}

export function sessionCookieAttributes(
  maxAgeSeconds = SESSION_COOKIE_MAX_AGE_SECONDS,
  secure = true,
) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: '/',
    maxAge: maxAgeSeconds,
  } as const;
}

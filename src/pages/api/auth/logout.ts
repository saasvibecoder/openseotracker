import type { APIRoute } from 'astro';
import { jsonError } from '@/server/api/responses';

/**
 * Logout endpoint. Implemented in Phase 0 Stage 6 together with session
 * deletion. Until then it fails closed.
 */
export const POST: APIRoute = async () => {
  return jsonError('not_implemented', 'Sign out is not wired up yet.');
};

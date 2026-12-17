import type { APIRoute } from 'astro';
import { jsonError } from '@/server/api/responses';

/**
 * Login endpoint. Implemented in Phase 0 Stage 6 together with the users,
 * sessions, and memberships schema. Until then it fails closed.
 */
export const POST: APIRoute = async () => {
  return jsonError('not_implemented', 'Authentication is not wired up yet.');
};

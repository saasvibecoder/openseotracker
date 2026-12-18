/**
 * Centralized authorization: the single permission matrix for the app.
 *
 * Roles: owner > admin > member > viewer.
 * Every server-side check goes through `can` / `assertCan` — handlers and
 * services never encode role logic inline, so permission changes happen in
 * exactly one place.
 */

import { ForbiddenError } from './errors';
import { ROLE_RANK, type OrgRole, type Principal } from './principal';

export type Permission =
  | 'org:read'
  | 'org:update'
  | 'org:delete'
  | 'org:transfer_ownership'
  | 'org:read_audit'
  | 'project:read'
  | 'project:create'
  | 'project:update'
  | 'project:delete';

/** Minimum role required for each permission. */
const REQUIRED_ROLE: Record<Permission, OrgRole> = {
  'org:read': 'viewer',
  'org:update': 'admin',
  'org:delete': 'owner',
  'org:transfer_ownership': 'owner',
  'org:read_audit': 'viewer',
  'project:read': 'viewer',
  'project:create': 'member',
  'project:update': 'member',
  'project:delete': 'member',
};

export function can(principal: Principal | null, orgId: string, permission: Permission): boolean {
  if (!principal) return false;
  const membership = principal.membership;
  if (!membership || membership.orgId !== orgId) return false;
  const required = REQUIRED_ROLE[permission];
  return roleAtLeast(membership.role, required);
}

export function assertCan(
  principal: Principal | null,
  orgId: string,
  permission: Permission,
): void {
  if (!can(principal, orgId, permission)) throw new ForbiddenError();
}

function roleAtLeast(role: OrgRole, minRole: OrgRole): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minRole];
}

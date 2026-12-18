/** Authorization roles and server-side principal helpers. */

import { ForbiddenError } from './errors';

export type OrgRole = 'owner' | 'admin' | 'member' | 'viewer';

export const ROLE_RANK: Record<OrgRole, number> = {
  viewer: 0,
  member: 1,
  admin: 2,
  owner: 3,
};

export interface Principal {
  userId: string;
  email: string;
  name: string;
  sessionId: string;
  /** Role in the org the request targets, when the request is org-scoped. */
  membership: { orgId: string; role: OrgRole } | null;
}

export function hasRole(principal: Principal, orgId: string, minRole: OrgRole): boolean {
  const membership = principal.membership;
  if (!membership || membership.orgId !== orgId) return false;
  return ROLE_RANK[membership.role] >= ROLE_RANK[minRole];
}

export function assertRole(principal: Principal, orgId: string, minRole: OrgRole): void {
  if (!hasRole(principal, orgId, minRole)) {
    throw new ForbiddenError();
  }
}

/**
 * Organization management (Phase 1).
 *
 * Every operation resolves the caller's membership and checks the
 * centralized permission matrix before touching the database. Creation pairs
 * the organization with the creator's owner membership and rolls the
 * organization back if the membership write fails (D1 has no interactive
 * transactions); callers can never choose their own role.
 */

import { ConflictError, NotFoundError } from '@/server/domain/errors';
import { assertCan } from '@/server/domain/authorization';
import type { OrgRole, Principal } from '@/server/domain/principal';
import type {
  OrganizationRepository,
  MembershipRepository,
} from '@/server/infrastructure/db/tenant-repositories';
import type { Organization } from '@/db/schema';
import type { AuditService } from './audit-service';

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
  createdAt: number;
  updatedAt: number;
}

export class OrganizationService {
  constructor(
    private readonly orgs: OrganizationRepository,
    private readonly memberships: MembershipRepository,
    private readonly audit: AuditService,
  ) {}

  async create(
    principal: Principal,
    input: { name: string; slug?: string | undefined },
  ): Promise<OrganizationSummary> {
    const explicit = input.slug?.trim();
    const base =
      explicit ||
      input.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') ||
      'org';
    if (explicit && (await this.orgs.findBySlug(explicit)) !== null) {
      throw new ConflictError('An organization with this slug already exists');
    }
    let slug = base;
    for (let i = 0; (await this.orgs.findBySlug(slug)) !== null; i++) {
      if (i >= 50) throw new ConflictError('Could not derive a unique organization slug');
      slug = `${base}-${i + 1}`;
    }

    const orgId = crypto.randomUUID();
    const org = await this.orgs.insert({ id: orgId, name: input.name.trim(), slug });
    try {
      await this.memberships.insert({ orgId: org.id, userId: principal.userId, role: 'owner' });
    } catch (error) {
      await this.orgs.delete(org.id);
      throw error;
    }
    await this.audit.record({
      orgId: org.id,
      actorUserId: principal.userId,
      action: 'organization.created',
      resourceType: 'organization',
      resourceId: org.id,
    });
    return this.toSummary(org, 'owner');
  }

  async listForUser(userId: string): Promise<OrganizationSummary[]> {
    const rows = await this.memberships.findForUser(userId);
    return rows.map((r) => ({
      id: r.org.id,
      name: r.org.name,
      slug: r.org.slug,
      role: r.role,
      createdAt: r.org.createdAt,
      updatedAt: r.org.updatedAt,
    }));
  }

  async get(principal: Principal, orgId: string): Promise<Organization> {
    assertCan(principal, orgId, 'org:read');
    const org = await this.orgs.findById(orgId);
    if (!org) throw new NotFoundError('Organization not found');
    return org;
  }

  async update(
    principal: Principal,
    orgId: string,
    fields: { name?: string | undefined },
  ): Promise<Organization> {
    assertCan(principal, orgId, 'org:update');
    const org = await this.orgs.findById(orgId);
    if (!org) throw new NotFoundError('Organization not found');
    const updated = await this.orgs.update(orgId, { name: fields.name ?? org.name });
    if (!updated) throw new NotFoundError('Organization not found');
    await this.audit.record({
      orgId,
      actorUserId: principal.userId,
      action: 'organization.updated',
      resourceType: 'organization',
      resourceId: orgId,
      metadata: { fields: Object.keys(fields) },
    });
    return updated;
  }

  async delete(principal: Principal, orgId: string): Promise<void> {
    assertCan(principal, orgId, 'org:delete');
    const org = await this.orgs.findById(orgId);
    if (!org) throw new NotFoundError('Organization not found');
    await this.audit.record({
      orgId,
      actorUserId: principal.userId,
      action: 'organization.deleted',
      resourceType: 'organization',
      resourceId: orgId,
    });
    await this.orgs.delete(orgId);
  }

  async transferOwnership(
    principal: Principal,
    orgId: string,
    targetUserId: string,
  ): Promise<void> {
    assertCan(principal, orgId, 'org:transfer_ownership');
    if (targetUserId === principal.userId) {
      throw new ConflictError('You already own this organization');
    }
    const target = await this.memberships.find(orgId, targetUserId);
    if (!target) throw new NotFoundError('Target user is not a member of this organization');
    await this.memberships.updateRole(orgId, targetUserId, 'owner');
    await this.memberships.updateRole(orgId, principal.userId, 'admin');
    await this.audit.record({
      orgId,
      actorUserId: principal.userId,
      action: 'organization.ownership_transferred',
      resourceType: 'organization',
      resourceId: orgId,
      metadata: { toUserId: targetUserId },
    });
  }

  private toSummary(org: Organization, role: OrgRole): OrganizationSummary {
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      role,
      createdAt: org.createdAt,
      updatedAt: org.updatedAt,
    };
  }
}

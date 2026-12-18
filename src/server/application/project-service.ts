/**
 * Project management (Phase 1).
 *
 * Every operation: resolve membership → check the centralized permission
 * matrix → look the project up *scoped to the organization* → operate. A
 * project from another organization therefore 404s rather than leaking, and
 * guessed IDs grant nothing.
 */

import { ConflictError, NotFoundError } from '@/server/domain/errors';
import { assertCan } from '@/server/domain/authorization';
import type { Principal } from '@/server/domain/principal';
import type { ProjectRepository } from '@/server/infrastructure/db/tenant-repositories';
import type { Project } from '@/db/schema';
import type { AuditService } from './audit-service';
import type { UsageService } from './usage-service';

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'project'
  );
}

export class ProjectService {
  constructor(
    private readonly projects: ProjectRepository,
    private readonly audit: AuditService,
    private readonly quota?: UsageService,
  ) {}

  async create(
    principal: Principal,
    orgId: string,
    input: { name: string; slug?: string | undefined; description?: string | null | undefined },
  ): Promise<Project> {
    assertCan(principal, orgId, 'project:create');

    if (this.quota) {
      const entitlements = await this.quota.resolveEntitlements(orgId);
      const current = (await this.projects.listByOrg(orgId)).length;
      this.quota.enforceCountLimit('projects', current, 1, entitlements);
    }

    const explicit = input.slug?.trim();
    const base = explicit || slugify(input.name);
    if (explicit && (await this.projects.findBySlug(orgId, explicit)) !== null) {
      throw new ConflictError('A project with this slug already exists in this organization');
    }
    let slug = base;
    for (let i = 0; (await this.projects.findBySlug(orgId, slug)) !== null; i++) {
      if (i >= 50) throw new ConflictError('Could not derive a unique project slug');
      slug = `${base}-${i + 1}`;
    }

    const project = await this.projects.insert({
      id: crypto.randomUUID(),
      orgId,
      name: input.name.trim(),
      slug,
      description: input.description?.trim() || null,
      createdBy: principal.userId,
    });
    await this.audit.record({
      orgId,
      actorUserId: principal.userId,
      action: 'project.created',
      resourceType: 'project',
      resourceId: project.id,
    });
    return project;
  }

  async list(principal: Principal, orgId: string): Promise<Project[]> {
    assertCan(principal, orgId, 'project:read');
    return this.projects.listByOrg(orgId);
  }

  async get(principal: Principal, orgId: string, projectId: string): Promise<Project> {
    assertCan(principal, orgId, 'project:read');
    const project = await this.projects.findByIdInOrg(orgId, projectId);
    if (!project) throw new NotFoundError('Project not found');
    return project;
  }

  async update(
    principal: Principal,
    orgId: string,
    projectId: string,
    fields: { name?: string | undefined; description?: string | null | undefined },
  ): Promise<Project> {
    assertCan(principal, orgId, 'project:update');
    const existing = await this.projects.findByIdInOrg(orgId, projectId);
    if (!existing) throw new NotFoundError('Project not found');
    const updated = await this.projects.update(orgId, projectId, {
      name: fields.name ?? existing.name,
      description:
        fields.description === undefined
          ? existing.description
          : fields.description?.trim() || null,
    });
    if (!updated) throw new NotFoundError('Project not found');
    await this.audit.record({
      orgId,
      actorUserId: principal.userId,
      action: 'project.updated',
      resourceType: 'project',
      resourceId: projectId,
      metadata: { fields: Object.keys(fields) },
    });
    return updated;
  }

  async delete(principal: Principal, orgId: string, projectId: string): Promise<void> {
    assertCan(principal, orgId, 'project:delete');
    const existing = await this.projects.findByIdInOrg(orgId, projectId);
    if (!existing) throw new NotFoundError('Project not found');
    await this.projects.delete(orgId, projectId);
    await this.audit.record({
      orgId,
      actorUserId: principal.userId,
      action: 'project.deleted',
      resourceType: 'project',
      resourceId: projectId,
    });
  }
}

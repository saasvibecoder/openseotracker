import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { seedTenant } from '../helpers/seed';
import { createDb } from '@/db/client';
import { ProjectRepository } from '@/server/infrastructure/db/tenant-repositories';
import { AuditService } from '@/server/application/audit-service';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { ProjectService } from '@/server/application/project-service';
import { ConflictError, ForbiddenError } from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';

/**
 * Phase 1 project management verification: creation, org-scoped listing,
 * update, deletion, and role gating (viewer read-only), plus slug handling.
 */

interface TestCtx {
  projects: ProjectService;
  db: DatabaseSync;
  orgId: string;
  owner: Principal;
  admin: Principal;
  member: Principal;
  viewer: Principal;
}

function principalOf(
  userId: string,
  orgId: string,
  role: 'owner' | 'admin' | 'member' | 'viewer',
): Principal {
  return {
    userId,
    email: `${userId}@test.local`,
    name: 'Test User',
    sessionId: 'session-1',
    membership: { orgId, role },
  };
}

async function build(): Promise<TestCtx> {
  const db = new DatabaseSync(':memory:');
  await applyMigrations(db);
  const drizzle = createDb(createD1Adapter(db));

  const audit = new AuditService(new AuditEventRepository(drizzle));
  const projects = new ProjectService(new ProjectRepository(drizzle), audit);

  const owner = 'user-owner';
  const admin = 'user-admin';
  const member = 'user-member';
  const viewer = 'user-viewer';
  const orgId = 'org-1';
  seedTenant(db, { orgId, orgSlug: 'org-1', userId: owner, role: 'owner' });
  // Additional memberships in the same org for role coverage:
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(admin, `${admin}@test.local`, 'Admin', 'hash', 1, 1);
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(member, `${member}@test.local`, 'Member', 'hash', 1, 1);
  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(viewer, `${viewer}@test.local`, 'Viewer', 'hash', 1, 1);
  db.prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(
    orgId,
    admin,
    'admin',
    1,
  );
  db.prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(
    orgId,
    member,
    'member',
    1,
  );
  db.prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(
    orgId,
    viewer,
    'viewer',
    1,
  );

  return {
    projects,
    db,
    orgId,
    owner: principalOf(owner, orgId, 'owner'),
    admin: principalOf(admin, orgId, 'admin'),
    member: principalOf(member, orgId, 'member'),
    viewer: principalOf(viewer, orgId, 'viewer'),
  };
}

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await build();
});

describe('project management', () => {
  it('a member can create a project that belongs to the correct organization', async () => {
    const project = await ctx.projects.create(ctx.member, ctx.orgId, {
      name: 'My Site',
      description: 'Corporate website',
    });
    expect(project).toMatchObject({
      orgId: ctx.orgId,
      name: 'My Site',
      slug: 'my-site',
      description: 'Corporate website',
    });
  });

  it('project listing is organization-scoped and slugs are unique per organization', async () => {
    await ctx.projects.create(ctx.member, ctx.orgId, { name: 'Blog' });
    await ctx.projects.create(ctx.member, ctx.orgId, { name: 'Blog', slug: 'blog-custom' });
    const list = await ctx.projects.list(ctx.viewer, ctx.orgId);
    expect(list).toHaveLength(2);
    expect(list.every((p) => p.orgId === ctx.orgId)).toBe(true);
    expect(list.map((p) => p.slug)).toEqual(['blog', 'blog-custom']);
  });

  it('duplicate derived slugs are suffixed, not rejected', async () => {
    const first = await ctx.projects.create(ctx.member, ctx.orgId, { name: 'Docs' });
    const second = await ctx.projects.create(ctx.member, ctx.orgId, { name: 'Docs' });
    expect(first.slug).toBe('docs');
    expect(second.slug).toBe('docs-1');
  });

  it('an explicit slug conflict is rejected', async () => {
    await ctx.projects.create(ctx.member, ctx.orgId, { name: 'A', slug: 'taken' });
    await expect(
      ctx.projects.create(ctx.member, ctx.orgId, { name: 'B', slug: 'taken' }),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('members and admins can update; viewers cannot', async () => {
    const project = await ctx.projects.create(ctx.member, ctx.orgId, { name: 'Before' });
    await expect(
      ctx.projects.update(ctx.viewer, ctx.orgId, project.id, { name: 'X' }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      ctx.projects.update(ctx.member, ctx.orgId, project.id, { name: 'After' }),
    ).resolves.toMatchObject({ name: 'After' });
    await expect(
      ctx.projects.update(ctx.admin, ctx.orgId, project.id, { description: 'by admin' }),
    ).resolves.toMatchObject({ description: 'by admin' });
  });

  it('members can delete; viewers cannot; deletion is org-scoped', async () => {
    const project = await ctx.projects.create(ctx.member, ctx.orgId, { name: 'Doomed' });
    await expect(ctx.projects.delete(ctx.viewer, ctx.orgId, project.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await ctx.projects.delete(ctx.member, ctx.orgId, project.id);
    await expect(ctx.projects.list(ctx.member, ctx.orgId)).resolves.toHaveLength(0);
  });

  it('project lifecycle writes audit events', async () => {
    const project = await ctx.projects.create(ctx.member, ctx.orgId, { name: 'Audited' });
    await ctx.projects.update(ctx.member, ctx.orgId, project.id, { name: 'Audited 2' });
    await ctx.projects.delete(ctx.member, ctx.orgId, project.id);

    const rows = ctx.db
      .prepare(
        "SELECT action FROM audit_events WHERE org_id = ? AND resource_type = 'project' ORDER BY created_at",
      )
      .all(ctx.orgId) as { action: string }[];
    expect(rows.map((r) => r.action)).toEqual([
      'project.created',
      'project.updated',
      'project.deleted',
    ]);
  });
});

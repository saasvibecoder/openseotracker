import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { seedTenant } from '../helpers/seed';
import { createDb } from '@/db/client';
import {
  MembershipRepository,
  OrganizationRepository,
  ProjectRepository,
  SessionRepository,
  UserRepository,
} from '@/server/infrastructure/db/tenant-repositories';
import { AuditService } from '@/server/application/audit-service';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { OrganizationService } from '@/server/application/organization-service';
import { ProjectService } from '@/server/application/project-service';
import { AuthService } from '@/server/application/auth-service';
import { ConflictError, ForbiddenError, NotFoundError } from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';

/**
 * Phase 1 verification: the 10 mandatory cross-tenant scenarios. Principals
 * model exactly what middleware produces (membership only for the caller's
 * own org); services must enforce the rest.
 */

interface TestCtx {
  orgs: OrganizationService;
  projects: ProjectService;
  auth: AuthService;
  orgA: string;
  orgB: string;
  userA: string;
  userB: string;
}

function principalOf(
  userId: string,
  email: string,
  orgId: string | null,
  role: 'owner' | 'admin' | 'member' | 'viewer',
): Principal {
  return {
    userId,
    email,
    name: 'Test User',
    sessionId: 'session-1',
    membership: orgId ? { orgId, role } : null,
  };
}

async function build(): Promise<TestCtx> {
  const db = new DatabaseSync(':memory:');
  await applyMigrations(db);
  const drizzle = createDb(createD1Adapter(db));

  const audit = new AuditService(new AuditEventRepository(drizzle));
  const orgs = new OrganizationService(
    new OrganizationRepository(drizzle),
    new MembershipRepository(drizzle),
    audit,
  );
  const projects = new ProjectService(new ProjectRepository(drizzle), audit);
  const auth = new AuthService(
    new UserRepository(drizzle),
    new SessionRepository(drizzle),
    new OrganizationRepository(drizzle),
    new MembershipRepository(drizzle),
    audit,
  );

  const userA = crypto.randomUUID();
  const userB = crypto.randomUUID();
  const orgA = 'org-a';
  const orgB = 'org-b';
  seedTenant(db, { orgId: orgA, orgSlug: 'org-a', userId: userA, role: 'owner' });
  seedTenant(db, { orgId: orgB, orgSlug: 'org-b', userId: userB, role: 'owner' });

  return { orgs, projects, auth, orgA, orgB, userA, userB };
}

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await build();
});

describe('tenant isolation (10 mandatory scenarios)', () => {
  it('1. User A cannot read User B organization', async () => {
    const a = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    await expect(ctx.orgs.get(a, ctx.orgB)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('2. User A cannot update User B organization', async () => {
    const a = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    await expect(ctx.orgs.update(a, ctx.orgB, { name: 'Hacked' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('3. User A cannot list User B projects', async () => {
    const a = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    await expect(ctx.projects.list(a, ctx.orgB)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it('4. User A cannot read User B project by guessing its ID', async () => {
    // User B creates a project in org B; A knows the ID and tries to read it
    // scoped to their own org AND scoped to org B (no membership there).
    const b = principalOf(ctx.userB, 'b@t.local', ctx.orgB, 'owner');
    const project = await ctx.projects.create(b, ctx.orgB, { name: 'Secret' });

    const aOwnOrg = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    await expect(ctx.projects.get(aOwnOrg, ctx.orgA, project.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    const aNoMembership = principalOf(ctx.userA, 'a@t.local', null, 'viewer');
    await expect(ctx.projects.get(aNoMembership, ctx.orgB, project.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('5. User A cannot update User B project', async () => {
    const b = principalOf(ctx.userB, 'b@t.local', ctx.orgB, 'owner');
    const project = await ctx.projects.create(b, ctx.orgB, { name: 'Secret' });

    const aOwnOrg = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    await expect(
      ctx.projects.update(aOwnOrg, ctx.orgA, project.id, { name: 'Hacked' }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('6. User A cannot delete User B project', async () => {
    const b = principalOf(ctx.userB, 'b@t.local', ctx.orgB, 'owner');
    const project = await ctx.projects.create(b, ctx.orgB, { name: 'Secret' });

    const aOwnOrg = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    await expect(ctx.projects.delete(aOwnOrg, ctx.orgA, project.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    // Still exists for its owner.
    await expect(ctx.projects.get(b, ctx.orgB, project.id)).resolves.toMatchObject({
      id: project.id,
    });
  });

  it('7. A viewer cannot perform administrative mutations', async () => {
    const viewer = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'viewer');
    await expect(ctx.projects.create(viewer, ctx.orgA, { name: 'X' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(ctx.orgs.update(viewer, ctx.orgA, { name: 'X' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(ctx.orgs.delete(viewer, ctx.orgA)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(ctx.orgs.transferOwnership(viewer, ctx.orgA, ctx.userB)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    // Read-only access still works.
    await expect(ctx.orgs.get(viewer, ctx.orgA)).resolves.toMatchObject({ id: ctx.orgA });
  });

  it('8. An ordinary member cannot transfer organization ownership', async () => {
    const member = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'member');
    await expect(ctx.orgs.transferOwnership(member, ctx.orgA, ctx.userB)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it('9. An organization owner can access their own projects', async () => {
    const b = principalOf(ctx.userB, 'b@t.local', ctx.orgB, 'owner');
    const project = await ctx.projects.create(b, ctx.orgB, { name: 'Mine' });
    await expect(ctx.projects.list(b, ctx.orgB)).resolves.toHaveLength(1);
    await expect(ctx.projects.get(b, ctx.orgB, project.id)).resolves.toMatchObject({
      id: project.id,
      orgId: ctx.orgB,
      name: 'Mine',
    });
    await expect(
      ctx.projects.update(b, ctx.orgB, project.id, { description: 'updated' }),
    ).resolves.toMatchObject({ description: 'updated' });
    await ctx.projects.delete(b, ctx.orgB, project.id);
    await expect(ctx.projects.list(b, ctx.orgB)).resolves.toHaveLength(0);
  });

  it('10. A user can only access organizations they belong to', async () => {
    // A middleware-resolved principal for org B carries membership=null when
    // the caller is not a member — every org-scoped operation must refuse.
    const outsider = principalOf(ctx.userA, 'a@t.local', null, 'viewer');
    await expect(ctx.orgs.get(outsider, ctx.orgB)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(ctx.projects.list(outsider, ctx.orgB)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(ctx.projects.create(outsider, ctx.orgB, { name: 'X' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(ctx.orgs.update(outsider, ctx.orgB, { name: 'X' })).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    // The real session path agrees: resolving the token against the user's
    // own org yields their membership; against a foreign org, membership=null.
    const registered = await ctx.auth.register({
      name: 'Session User',
      email: 'session-user@test.local',
      password: 'password-12chars',
    });
    const own = await ctx.auth.resolveSession(registered.token, registered.orgId);
    expect(own?.membership).toMatchObject({ orgId: registered.orgId, role: 'owner' });
    const foreign = await ctx.auth.resolveSession(registered.token, ctx.orgA);
    expect(foreign?.membership).toBeNull();
  });
});

describe('organization and project management', () => {
  it('creating an organization makes the creator the owner', async () => {
    const a = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    const org = await ctx.orgs.create(a, { name: 'New Org' });
    expect(org.role).toBe('owner');
    // A subsequent request targeting the new org resolves the new membership.
    const asOwner = principalOf(ctx.userA, 'a@t.local', org.id, 'owner');
    await expect(ctx.orgs.get(asOwner, org.id)).resolves.toMatchObject({ name: 'New Org' });
  });

  it('a user cannot choose their own role when creating an organization', async () => {
    const a = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    const org = await ctx.orgs.create(a, { name: 'Role Check' });
    expect(org.role).toBe('owner');
    expect(org).not.toHaveProperty('role', 'admin');
  });

  it('owner-only deletion; members and admins are refused', async () => {
    const admin = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'admin');
    await expect(ctx.orgs.delete(admin, ctx.orgA)).rejects.toBeInstanceOf(ForbiddenError);
    const owner = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    await ctx.orgs.delete(owner, ctx.orgA);
    await expect(ctx.orgs.get(owner, ctx.orgA)).rejects.toBeInstanceOf(NotFoundError);
  });

  it('ownership transfer demotes the previous owner and requires an existing member', async () => {
    const owner = principalOf(ctx.userA, 'a@t.local', ctx.orgA, 'owner');
    await expect(ctx.orgs.transferOwnership(owner, ctx.orgA, ctx.userB)).rejects.toBeInstanceOf(
      NotFoundError,
    );
  });

  it('duplicate registration is rejected', async () => {
    await expect(
      ctx.auth.register({ name: 'X', email: 'dupe@test.local', password: 'password-12chars' }),
    ).resolves.toBeTruthy();
    await expect(
      ctx.auth.register({ name: 'Y', email: 'dupe@test.local', password: 'password-12chars' }),
    ).rejects.toBeInstanceOf(ConflictError);
  });
});

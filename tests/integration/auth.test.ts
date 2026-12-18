import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { createDb } from '@/db/client';
import {
  MembershipRepository,
  OrganizationRepository,
  SessionRepository,
  UserRepository,
} from '@/server/infrastructure/db/tenant-repositories';
import { AuditService } from '@/server/application/audit-service';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { AuthService } from '@/server/application/auth-service';
import { UnauthorizedError } from '@/server/domain/errors';

/**
 * Phase 1 authentication verification against the real services and schema.
 * Registration, duplicate-email rejection, login (incl. invalid credentials),
 * logout invalidation, and session expiry.
 */

interface TestCtx {
  auth: AuthService;
  db: DatabaseSync;
}

async function build(): Promise<TestCtx> {
  const db = new DatabaseSync(':memory:');
  await applyMigrations(db);
  const drizzle = createDb(createD1Adapter(db));
  const audit = new AuditService(new AuditEventRepository(drizzle));
  const auth = new AuthService(
    new UserRepository(drizzle),
    new SessionRepository(drizzle),
    new OrganizationRepository(drizzle),
    new MembershipRepository(drizzle),
    audit,
  );
  return { auth, db };
}

let ctx: TestCtx;
beforeEach(async () => {
  ctx = await build();
});

describe('authentication', () => {
  it('registration creates the user and an owned personal organization', async () => {
    const result = await ctx.auth.register({
      name: 'Ada Lovelace',
      email: 'ada@test.local',
      password: 'correct-horse-battery',
    });
    expect(result.userId).toBeTruthy();
    expect(result.orgId).toBeTruthy();
    expect(result.token).toBeTruthy();

    const principal = await ctx.auth.resolveSession(result.token, result.orgId);
    expect(principal?.membership).toMatchObject({ orgId: result.orgId, role: 'owner' });
  });

  it('duplicate email registration is rejected', async () => {
    await ctx.auth.register({
      name: 'First',
      email: 'dupe@test.local',
      password: 'password-12chars',
    });
    await expect(
      ctx.auth.register({ name: 'Second', email: 'dupe@test.local', password: 'password-12chars' }),
    ).rejects.toMatchObject({ name: 'ConflictError' });
  });

  it('login works with valid credentials and rejects unknown email and wrong password with the same error', async () => {
    await ctx.auth.register({
      name: 'Login User',
      email: 'login@test.local',
      password: 'password-12chars',
    });

    await expect(
      ctx.auth.login({ email: 'login@test.local', password: 'password-12chars' }),
    ).resolves.toHaveProperty('token');

    const [unknownEmail, wrongPassword] = await Promise.all([
      ctx.auth
        .login({ email: 'nosuchuser@test.local', password: 'password-12chars' })
        .catch((error: unknown) => error),
      ctx.auth
        .login({ email: 'login@test.local', password: 'wrong-password!' })
        .catch((error: unknown) => error),
    ]);
    expect(unknownEmail).toBeInstanceOf(UnauthorizedError);
    expect(wrongPassword).toBeInstanceOf(UnauthorizedError);
    expect((unknownEmail as Error).message).toBe((wrongPassword as Error).message);
    expect((unknownEmail as Error).message).toBe('Invalid email or password');
  });

  it('logout invalidates the session', async () => {
    const registered = await ctx.auth.register({
      name: 'Logout User',
      email: 'logout@test.local',
      password: 'password-12chars',
    });
    const principal = await ctx.auth.resolveSession(registered.token, registered.orgId);
    expect(principal).not.toBeNull();

    await ctx.auth.logout(principal!.sessionId);
    expect(await ctx.auth.resolveSession(registered.token, registered.orgId)).toBeNull();
  });

  it('expired sessions are rejected', async () => {
    const registered = await ctx.auth.register({
      name: 'Expiry User',
      email: 'expiry@test.local',
      password: 'password-12chars',
    });
    expect(await ctx.auth.resolveSession(registered.token, registered.orgId)).not.toBeNull();

    const past = Math.floor(Date.now() / 1000) - 10;
    ctx.db.prepare('UPDATE sessions SET expires_at = ?').run(past);
    expect(await ctx.auth.resolveSession(registered.token, registered.orgId)).toBeNull();
  });

  it('schema constraints: unique email, unique org slug, unique membership pair', async () => {
    const now = Math.floor(Date.now() / 1000);
    ctx.db
      .prepare(
        'INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run('u1', 'constraint@test.local', 'U1', 'hash', now, now);
    expect(() =>
      ctx.db
        .prepare(
          'INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run('u2', 'constraint@test.local', 'U2', 'hash', now, now),
    ).toThrow();

    ctx.db
      .prepare(
        'INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('o1', 'Org One', 'same-slug', now, now);
    expect(() =>
      ctx.db
        .prepare(
          'INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
        )
        .run('o2', 'Org Two', 'same-slug', now, now),
    ).toThrow();

    ctx.db
      .prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
      .run('o1', 'u1', 'owner', now);
    expect(() =>
      ctx.db
        .prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)')
        .run('o1', 'u1', 'member', now),
    ).toThrow();
  });
});

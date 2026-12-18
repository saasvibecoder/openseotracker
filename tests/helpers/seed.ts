import type { DatabaseSync } from 'node:sqlite';
import { nowSeconds } from '@/db/clock';

export interface SeedOptions {
  orgId: string;
  orgSlug?: string;
  userId?: string;
  role?: 'owner' | 'admin' | 'member' | 'viewer';
  withProject?: { projectId: string; projectSlug?: string };
}

/** Seeds a user + org (+ optional membership and project) directly via SQL. */
export function seedTenant(
  db: DatabaseSync,
  options: SeedOptions,
): { userId: string; orgId: string; projectId: string | null } {
  const userId = options.userId ?? crypto.randomUUID();
  const now = nowSeconds();

  db.prepare(
    'INSERT INTO users (id, email, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(userId, `${userId}@test.local`, 'Test User', 'pbkdf2$100000$c2FsdA==$aGFzaA==', now, now);

  db.prepare(
    'INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
  ).run(options.orgId, 'Test Org', options.orgSlug ?? `org-${options.orgId}`, now, now);

  db.prepare('INSERT INTO memberships (org_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(
    options.orgId,
    userId,
    options.role ?? 'owner',
    now,
  );

  let projectId: string | null = null;
  if (options.withProject) {
    projectId = options.withProject.projectId;
    db.prepare(
      'INSERT INTO projects (id, org_id, name, slug, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(
      projectId,
      options.orgId,
      'Test Project',
      options.withProject.projectSlug ?? 'test-project',
      userId,
      now,
      now,
    );
  }

  return { userId, orgId: options.orgId, projectId };
}

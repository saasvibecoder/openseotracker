import { and, eq, lt } from 'drizzle-orm';
import type { Database } from '@/db/client';
import {
  memberships,
  organizations,
  projects,
  sessions,
  users,
  type Membership,
  type Organization,
  type Project,
  type Session,
  type User,
} from '@/db/schema';
import { nowSeconds } from '@/db/clock';

/** D1 repositories for users, orgs, memberships, projects, sessions. */

export class UserRepository {
  constructor(private readonly db: Database) {}

  async findByEmail(email: string): Promise<User | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase()))
      .limit(1);
    return row ?? null;
  }

  async findById(id: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  async insert(
    user: Omit<User, 'createdAt' | 'updatedAt'> & { createdAt?: number },
  ): Promise<User> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(users)
      .values({ ...user, createdAt: user.createdAt ?? now, updatedAt: now })
      .returning();
    if (!row) throw new Error('Failed to insert user');
    return row;
  }
}

export class SessionRepository {
  constructor(private readonly db: Database) {}

  async insert(session: Omit<Session, 'createdAt'> & { createdAt?: number }): Promise<Session> {
    const [row] = await this.db
      .insert(sessions)
      .values({ ...session, createdAt: session.createdAt ?? nowSeconds() })
      .returning();
    if (!row) throw new Error('Failed to insert session');
    return row;
  }

  async findByTokenHash(tokenHash: string): Promise<Session | null> {
    const [row] = await this.db
      .select()
      .from(sessions)
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);
    return row ?? null;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.id, id));
  }

  async deleteExpired(now: number): Promise<void> {
    await this.db.delete(sessions).where(lt(sessions.expiresAt, now));
  }

  async touch(id: string): Promise<void> {
    await this.db.update(sessions).set({ lastSeenAt: nowSeconds() }).where(eq(sessions.id, id));
  }
}

export class OrganizationRepository {
  constructor(private readonly db: Database) {}

  async insert(org: Omit<Organization, 'createdAt' | 'updatedAt'>): Promise<Organization> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(organizations)
      .values({ ...org, createdAt: now, updatedAt: now })
      .returning();
    if (!row) throw new Error('Failed to insert organization');
    return row;
  }

  async findById(id: string): Promise<Organization | null> {
    const [row] = await this.db
      .select()
      .from(organizations)
      .where(eq(organizations.id, id))
      .limit(1);
    return row ?? null;
  }

  async findBySlug(slug: string): Promise<Organization | null> {
    const [row] = await this.db
      .select()
      .from(organizations)
      .where(eq(organizations.slug, slug))
      .limit(1);
    return row ?? null;
  }

  async update(
    id: string,
    fields: Partial<Pick<Organization, 'name' | 'slug'>>,
  ): Promise<Organization | null> {
    const [row] = await this.db
      .update(organizations)
      .set({ ...fields, updatedAt: nowSeconds() })
      .where(eq(organizations.id, id))
      .returning();
    return row ?? null;
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(organizations).where(eq(organizations.id, id));
  }
}

export class MembershipRepository {
  constructor(private readonly db: Database) {}

  async insert(membership: Omit<Membership, 'createdAt'>): Promise<Membership> {
    const [row] = await this.db
      .insert(memberships)
      .values({ ...membership, createdAt: nowSeconds() })
      .returning();
    if (!row) throw new Error('Failed to insert membership');
    return row;
  }

  async findForUser(userId: string): Promise<(Membership & { org: Organization })[]> {
    const rows = await this.db
      .select({ membership: memberships, org: organizations })
      .from(memberships)
      .innerJoin(organizations, eq(memberships.orgId, organizations.id))
      .where(eq(memberships.userId, userId))
      .orderBy(organizations.createdAt);
    return rows.map((r) => ({ ...r.membership, org: r.org }));
  }

  async find(orgId: string, userId: string): Promise<Membership | null> {
    const [row] = await this.db
      .select()
      .from(memberships)
      .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)))
      .limit(1);
    return row ?? null;
  }

  async listByOrg(
    orgId: string,
  ): Promise<(Membership & { userName: string; userEmail: string })[]> {
    const rows = await this.db
      .select({ membership: memberships, userName: users.name, userEmail: users.email })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(eq(memberships.orgId, orgId));
    return rows.map((r) => ({ ...r.membership, userName: r.userName, userEmail: r.userEmail }));
  }

  async updateRole(orgId: string, userId: string, role: Membership['role']): Promise<void> {
    await this.db
      .update(memberships)
      .set({ role })
      .where(and(eq(memberships.orgId, orgId), eq(memberships.userId, userId)));
  }
}

export class ProjectRepository {
  constructor(private readonly db: Database) {}

  async insert(project: Omit<Project, 'createdAt' | 'updatedAt'>): Promise<Project> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(projects)
      .values({ ...project, createdAt: now, updatedAt: now })
      .returning();
    if (!row) throw new Error('Failed to insert project');
    return row;
  }

  async findById(id: string): Promise<Project | null> {
    const [row] = await this.db.select().from(projects).where(eq(projects.id, id)).limit(1);
    return row ?? null;
  }

  async listByOrg(orgId: string): Promise<Project[]> {
    return this.db
      .select()
      .from(projects)
      .where(eq(projects.orgId, orgId))
      .orderBy(projects.createdAt);
  }

  async findByIdInOrg(orgId: string, id: string): Promise<Project | null> {
    const [row] = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.orgId, orgId), eq(projects.id, id)))
      .limit(1);
    return row ?? null;
  }

  async findBySlug(orgId: string, slug: string): Promise<Project | null> {
    const [row] = await this.db
      .select()
      .from(projects)
      .where(and(eq(projects.orgId, orgId), eq(projects.slug, slug)))
      .limit(1);
    return row ?? null;
  }

  async update(
    orgId: string,
    id: string,
    fields: Partial<Pick<Project, 'name' | 'slug' | 'description'>>,
  ): Promise<Project | null> {
    const [row] = await this.db
      .update(projects)
      .set({ ...fields, updatedAt: nowSeconds() })
      .where(and(eq(projects.orgId, orgId), eq(projects.id, id)))
      .returning();
    return row ?? null;
  }

  async delete(orgId: string, id: string): Promise<void> {
    await this.db.delete(projects).where(and(eq(projects.orgId, orgId), eq(projects.id, id)));
  }
}

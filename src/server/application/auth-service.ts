import type { UserRepository } from '@/server/infrastructure/db/tenant-repositories';
import type { SessionRepository } from '@/server/infrastructure/db/tenant-repositories';
import type { OrganizationRepository } from '@/server/infrastructure/db/tenant-repositories';
import type { MembershipRepository } from '@/server/infrastructure/db/tenant-repositories';
import type { AuditService } from './audit-service';
import {
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
} from '@/server/security/crypto';
import { UnauthorizedError, ConflictError } from '@/server/domain/errors';
import { nowSeconds } from '@/db/clock';
import type { Principal, OrgRole } from '@/server/domain/principal';

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days

/**
 * Authentication service: registration (with first-org onboarding), login,
 * logout, and session resolution for requests.
 *
 * Dependencies are injected so HTTP handlers and background consumers share
 * the exact same code paths.
 */
export class AuthService {
  constructor(
    private readonly users: UserRepository,
    private readonly sessions: SessionRepository,
    private readonly orgs: OrganizationRepository,
    private readonly memberships: MembershipRepository,
    private readonly audit: AuditService,
  ) {}

  async register(input: {
    name: string;
    email: string;
    password: string;
    ip?: string | null;
  }): Promise<{ userId: string; orgId: string; token: string }> {
    const email = input.email.toLowerCase().trim();
    const existing = await this.users.findByEmail(email);
    if (existing) throw new ConflictError('An account with this email already exists');

    const passwordHash = await hashPassword(input.password);
    const user = await this.users.insert({
      id: crypto.randomUUID(),
      email,
      name: input.name.trim(),
      passwordHash,
      emailVerifiedAt: null,
    });

    const org = await this.createPersonalOrg(user.id, user.name);
    await this.audit.record({
      orgId: org.id,
      actorUserId: user.id,
      action: 'user.registered',
      resourceType: 'user',
      resourceId: user.id,
      ip: input.ip ?? null,
    });

    const token = await this.issueSession(user.id, input.ip ?? null, null);
    return { userId: user.id, orgId: org.id, token };
  }

  async login(input: {
    email: string;
    password: string;
    ip?: string | null;
    userAgent?: string | null;
  }): Promise<{ userId: string; token: string }> {
    const email = input.email.toLowerCase().trim();
    const user = await this.users.findByEmail(email);
    // Same error for unknown email and wrong password (no account enumeration).
    if (!user) {
      await verifyPassword(input.password, 'pbkdf2$100000$AAAA$AAAA');
      throw new UnauthorizedError('Invalid email or password');
    }

    const valid = await verifyPassword(input.password, user.passwordHash);
    if (!valid) throw new UnauthorizedError('Invalid email or password');

    const token = await this.issueSession(user.id, input.ip ?? null, input.userAgent ?? null);
    await this.audit.record({
      orgId: await this.primaryOrgId(user.id),
      actorUserId: user.id,
      action: 'user.logged_in',
      resourceType: 'user',
      resourceId: user.id,
      ip: input.ip ?? null,
    });
    return { userId: user.id, token };
  }

  async logout(sessionId: string, principal?: Principal): Promise<void> {
    await this.sessions.delete(sessionId);
    if (principal?.membership) {
      await this.audit.record({
        orgId: principal.membership.orgId,
        actorUserId: principal.userId,
        action: 'user.logged_out',
        resourceType: 'session',
        resourceId: sessionId,
      });
    }
  }

  /** Resolves a session cookie token to a principal, or null. */
  async resolveSession(token: string, orgId?: string | null): Promise<Principal | null> {
    const tokenHash = await hashSessionToken(token);
    const session = await this.sessions.findByTokenHash(tokenHash);
    if (!session) return null;

    const now = nowSeconds();
    if (session.expiresAt <= now) {
      await this.sessions.delete(session.id);
      return null;
    }

    const user = await this.users.findById(session.userId);
    if (!user) return null;

    await this.sessions.touch(session.id);

    const membership = orgId ? await this.memberships.find(orgId, user.id) : null;
    const effectiveMembership = membership ?? (orgId ? null : await this.firstMembership(user.id));

    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      sessionId: session.id,
      membership: effectiveMembership
        ? { orgId: effectiveMembership.orgId, role: effectiveMembership.role as OrgRole }
        : null,
    };
  }

  private async issueSession(
    userId: string,
    ip: string | null,
    userAgent: string | null,
  ): Promise<string> {
    const token = generateSessionToken();
    await this.sessions.insert({
      id: crypto.randomUUID(),
      userId,
      tokenHash: await hashSessionToken(token),
      expiresAt: nowSeconds() + SESSION_TTL_SECONDS,
      lastSeenAt: nowSeconds(),
      userAgent,
      ip,
    });
    return token;
  }

  private async createPersonalOrg(userId: string, displayName: string): Promise<{ id: string }> {
    const base = `org-${
      displayName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'owner'
    }`;
    let slug = base;
    for (let i = 0; (await this.orgs.findBySlug(slug)) !== null; i++) {
      slug = `${base}-${i + 1}`;
    }
    const org = await this.orgs.insert({
      id: crypto.randomUUID(),
      name: `${displayName}'s organization`,
      slug,
    });
    await this.memberships.insert({ orgId: org.id, userId, role: 'owner' });
    return org;
  }

  private async firstMembership(userId: string): Promise<{ orgId: string; role: string } | null> {
    const all = await this.memberships.findForUser(userId);
    return all[0] ?? null;
  }

  private async primaryOrgId(userId: string): Promise<string> {
    const membership = await this.firstMembership(userId);
    return membership?.orgId ?? 'unknown';
  }
}

import { and, eq, desc, lt } from 'drizzle-orm';
import type { Database } from '@/db/client';
import { auditEvents, type NewAuditEvent } from '@/db/schema';

/**
 * D1 repository for audit events. Repositories are the only place that knows
 * about Drizzle/SQL; services depend on these classes, tests can substitute
 * them.
 */
export class AuditEventRepository {
  constructor(private readonly db: Database) {}

  async insert(event: NewAuditEvent): Promise<void> {
    await this.db.insert(auditEvents).values(event);
  }

  async listByOrg(orgId: string, limit = 50): Promise<(typeof auditEvents.$inferSelect)[]> {
    return this.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.orgId, orgId))
      .orderBy(desc(auditEvents.createdAt))
      .limit(limit);
  }

  async countByOrgSince(orgId: string, sinceSeconds: number): Promise<number> {
    const rows = await this.db
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(and(eq(auditEvents.orgId, orgId), lt(auditEvents.createdAt, sinceSeconds)));
    return rows.length;
  }
}

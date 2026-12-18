import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import { jobs, type Job, type NewJob, type JobStatus } from '@/db/schema';
import { nowSeconds } from '@/db/clock';

/** D1 repository for the jobs table. Used by JobService only. */
export class JobRepository {
  constructor(private readonly db: Database) {}

  async insert(job: NewJob): Promise<Job> {
    const [row] = await this.db.insert(jobs).values(job).returning();
    if (!row) throw new Error('Failed to insert job');
    return row;
  }

  async findById(id: string): Promise<Job | null> {
    const [row] = await this.db.select().from(jobs).where(eq(jobs.id, id)).limit(1);
    return row ?? null;
  }

  async findByIdempotencyKey(key: string): Promise<Job | null> {
    const [row] = await this.db.select().from(jobs).where(eq(jobs.idempotencyKey, key)).limit(1);
    return row ?? null;
  }

  async update(id: string, patch: Partial<Omit<Job, 'id' | 'orgId'>>): Promise<Job | null> {
    const [row] = await this.db
      .update(jobs)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(eq(jobs.id, id))
      .returning();
    return row ?? null;
  }

  /** Jobs that claim to be queued but were never picked up, or stuck running. */
  async statsByOrg(orgId: string): Promise<{ status: string; type: string; count: number }[]> {
    return this.db
      .select({
        status: jobs.status,
        type: jobs.type,
        count: sql<number>`count(*)`,
      })
      .from(jobs)
      .where(eq(jobs.orgId, orgId))
      .groupBy(jobs.status, jobs.type);
  }

  async findStale(statuses: JobStatus[], olderThanSeconds: number, limit = 50): Promise<Job[]> {
    const cutoff = nowSeconds() - olderThanSeconds;
    return this.db
      .select()
      .from(jobs)
      .where(
        and(
          inArray(jobs.status, statuses),
          lte(jobs.updatedAt, cutoff),
          or(lte(jobs.runAt, nowSeconds()), isNull(jobs.startedAt)),
        ),
      )
      .limit(limit);
  }
}

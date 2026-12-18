import type { JobRepository } from '@/server/infrastructure/db/job-repository';
import type { JobQueue } from '@/server/infrastructure/queue';
import type { Job, JobStatus } from '@/db/schema';
import { nowSeconds } from '@/db/clock';
import { NotFoundError } from '@/server/domain/errors';

/**
 * Background job pipeline service (see Doc/BACKGROUND-JOBS.md).
 *
 * Lifecycle: create (pending) -> dispatch (queued, message sent to the queue)
 * -> execute (running -> completed | failed) with bounded retries.
 *
 * Idempotency: `create` with an idempotencyKey returns the existing job
 * instead of creating a duplicate; `handleMessage` acks messages whose job is
 * no longer queued (duplicate delivery never re-executes the operation).
 *
 * The same service instance is used by HTTP handlers (create/dispatch), the
 * queue consumer (handleMessage), and cron tasks (requeueStale).
 */

export type JobExecutor = (payload: unknown, job: Job) => Promise<void>;

export class JobService {
  constructor(
    private readonly jobs: JobRepository,
    private readonly queue: JobQueue,
    private executors: Map<string, JobExecutor> = new Map(),
  ) {}

  registerExecutor(type: string, executor: JobExecutor): void {
    this.executors.set(type, executor);
  }

  async stats(orgId: string): Promise<{
    totals: Record<string, number>;
    byType: { type: string; status: string; count: number }[];
  }> {
    const rows = await this.jobs.statsByOrg(orgId);
    const totals: Record<string, number> = {};
    for (const row of rows) {
      totals[row.status] = (totals[row.status] ?? 0) + row.count;
    }
    return {
      totals,
      byType: rows.map((row) => ({ type: row.type, status: row.status, count: row.count })),
    };
  }

  async createJob(input: {
    orgId: string;
    projectId?: string | null;
    type: string;
    payload: unknown;
    idempotencyKey?: string | null;
    maxAttempts?: number;
    runAt?: number;
  }): Promise<{ job: Job; deduplicated: boolean }> {
    if (input.idempotencyKey) {
      const existing = await this.jobs.findByIdempotencyKey(input.idempotencyKey);
      if (existing) return { job: existing, deduplicated: true };
    }

    if (!this.executors.has(input.type)) {
      throw new NotFoundError(`No executor registered for job type "${input.type}"`);
    }

    const job = await this.jobs.insert({
      id: crypto.randomUUID(),
      orgId: input.orgId,
      projectId: input.projectId ?? null,
      type: input.type,
      status: 'pending',
      payload: input.payload,
      attempts: 0,
      maxAttempts: input.maxAttempts ?? 3,
      idempotencyKey: input.idempotencyKey ?? null,
      queueMessageId: null,
      runAt: input.runAt ?? nowSeconds(),
      startedAt: null,
      completedAt: null,
      failedAt: null,
      error: null,
      createdAt: nowSeconds(),
      updatedAt: nowSeconds(),
    });
    return { job, deduplicated: false };
  }

  async dispatch(job: Job, options?: { delaySeconds?: number }): Promise<Job> {
    await this.queue.send(
      {
        jobId: job.id,
        orgId: job.orgId,
        projectId: job.projectId,
        type: job.type,
        idempotencyKey: job.idempotencyKey,
      },
      options,
    );
    const updated = await this.jobs.update(job.id, { status: 'queued' });
    return updated ?? job;
  }

  /**
   * Handles one queue message. Returns the message verdict; the consumer maps
   * it to ack/retry. Duplicate or cancelled deliveries ack without executing.
   */
  async handleMessage(
    message: { jobId: string },
    logger: JobLogger,
  ): Promise<{ verdict: 'ack' | 'retry'; job: Job | null }> {
    const job = await this.jobs.findById(message.jobId);

    if (!job) {
      logger.warn('job row missing for queue message', { jobId: message.jobId });
      return { verdict: 'ack', job: null };
    }
    if (job.status !== 'queued') {
      logger.warn('duplicate delivery ignored', { jobId: job.id, status: job.status });
      return { verdict: 'ack', job };
    }

    const running = await this.jobs.update(job.id, {
      status: 'running',
      attempts: job.attempts + 1,
      startedAt: job.startedAt ?? nowSeconds(),
    });
    const current = running ?? job;

    try {
      const executor = this.executors.get(current.type);
      if (!executor) throw new Error(`No executor registered for job type "${current.type}"`);
      await executor(current.payload, current);
      const completed = await this.jobs.update(current.id, {
        status: 'completed',
        completedAt: nowSeconds(),
        error: null,
      });
      return { verdict: 'ack', job: completed ?? current };
    } catch (error) {
      const message_ = error instanceof Error ? error.message : String(error);
      const canRetry = current.attempts < current.maxAttempts;
      logger.error('job execution failed', {
        jobId: current.id,
        type: current.type,
        error: message_,
        canRetry,
      });

      if (canRetry) {
        await this.jobs.update(current.id, {
          status: 'queued',
          error: { message: message_, attempt: current.attempts },
        });
        return { verdict: 'retry', job: current };
      }

      const failed = await this.jobs.update(current.id, {
        status: 'failed',
        failedAt: nowSeconds(),
        error: { message: message_, attempt: current.attempts },
      });
      return { verdict: 'ack', job: failed ?? current };
    }
  }

  /** Re-enqueues queued jobs whose visibility expired without a message. */
  async requeueStale(olderThanSeconds: number, logger: JobLogger): Promise<number> {
    const stale = await this.jobs.findStale(['queued'], olderThanSeconds);
    let count = 0;
    for (const job of stale) {
      await this.queue.send({
        jobId: job.id,
        orgId: job.orgId,
        projectId: job.projectId,
        type: job.type,
        idempotencyKey: job.idempotencyKey,
      });
      count++;
    }
    if (count > 0) logger.warn('requeued stale jobs', { count });
    return count;
  }

  async cancel(jobId: string, orgId: string): Promise<Job> {
    const job = await this.jobs.findById(jobId);
    if (!job || job.orgId !== orgId) throw new NotFoundError('Job not found');
    if (job.status === 'completed' || job.status === 'failed') return job;
    const cancelled = await this.jobs.update(job.id, { status: 'cancelled' });
    return cancelled ?? job;
  }

  async getById(jobId: string, orgId: string): Promise<Job | null> {
    const job = await this.jobs.findById(jobId);
    if (!job || job.orgId !== orgId) return null;
    return job;
  }
}

export interface JobLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export type { JobStatus };

import type { AuditService } from '@/server/application/audit-service';
import type { JobService } from '@/server/application/job-service';
import type { RankCheckOutcome } from '@/server/application/rank-tracking-service';
import { RANK_CHECK_JOB_TYPE } from '@/server/application/rank-tracking-service';

/**
 * Job executors.
 *
 * Each executor is a pure domain operation: it receives the payload, the job
 * row, and its dependencies. Executors are registered on the shared
 * `JobService`, which is used by the HTTP API (create/dispatch), the queue
 * consumer (execute), and cron (requeue stale).
 */

export const EXAMPLE_AUDIT_WRITE = 'example.audit_write';

export function registerExampleExecutor(jobs: JobService, audit: AuditService): void {
  jobs.registerExecutor(EXAMPLE_AUDIT_WRITE, async (payload, job) => {
    const message =
      typeof payload === 'object' && payload !== null && 'message' in payload
        ? String((payload as { message: unknown }).message)
        : '';

    await audit.record({
      orgId: job.orgId,
      actorUserId: null,
      action: 'job.example_executed',
      resourceType: 'job',
      resourceId: job.id,
      metadata: { message },
    });
  });
}

export function registerAllExecutors(jobs: JobService, audit: AuditService): void {
  registerExampleExecutor(jobs, audit);
}

/**
 * Rank tracking check executor (Phase 3). The payload carries the config and
 * keyword IDs; the org/project come from the job row so a tampered payload
 * cannot cross tenant boundaries. Duplicate deliveries are skipped by the
 * JobService lifecycle before the executor runs.
 */
export function registerRankCheckExecutor(
  jobs: JobService,
  rankCheck: {
    execute(input: {
      orgId: string;
      projectId: string;
      configId: string;
      keywordId: string;
      userId: string | null;
    }): Promise<RankCheckOutcome>;
  },
): void {
  jobs.registerExecutor(RANK_CHECK_JOB_TYPE, async (payload, job) => {
    const p = (payload ?? {}) as { configId?: unknown; keywordId?: unknown };
    if (typeof p.configId !== 'string' || typeof p.keywordId !== 'string') {
      throw new Error(
        `Invalid ${RANK_CHECK_JOB_TYPE} payload: configId and keywordId are required`,
      );
    }
    await rankCheck.execute({
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      configId: p.configId,
      keywordId: p.keywordId,
      userId: null,
    });
  });
}

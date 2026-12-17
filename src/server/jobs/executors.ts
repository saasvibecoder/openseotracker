import type { AuditService } from '@/server/application/audit-service';
import type { JobService } from '@/server/application/job-service';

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

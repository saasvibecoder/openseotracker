import type { AuditService } from '@/server/application/audit-service';
import {
  BACKLINK_JOB_TYPES,
  type BacklinkAnalysisService,
  type BacklinkRunType,
} from '@/server/application/backlink-service';
import type { BacklinkConfigRepository } from '@/server/infrastructure/db/backlink-repository';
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

/**
 * Backlink analysis executors (Phase 6). One executor body serves all seven
 * backlink job types: the payload carries configId/runId/runType, while
 * org/project always come from the job row so a tampered payload cannot
 * cross tenant boundaries. Scheduled (cron) payloads carry no runId; the
 * executor creates the run row itself via `dispatchRun`, which is
 * idempotency-keyed, so duplicate queue deliveries never duplicate runs.
 */
export interface BacklinkExecutorDeps {
  analysis: BacklinkAnalysisService;
  configs: BacklinkConfigRepository;
}

const BACKLINK_RUN_TYPES: readonly BacklinkRunType[] = [
  'summary',
  'full_backlink_analysis',
  'referring_domains',
  'anchors',
  'competitor_discovery',
  'backlink_gap',
  'historical_analysis',
];

export function registerBacklinkExecutors(jobs: JobService, deps: BacklinkExecutorDeps): void {
  const execute = async (
    payload: unknown,
    job: { orgId: string; projectId: string | null },
  ): Promise<void> => {
    const p = (payload ?? {}) as { configId?: unknown; runId?: unknown; runType?: unknown };
    if (typeof p.configId !== 'string' || p.configId.length === 0) {
      throw new Error('Invalid backlink job payload: configId is required');
    }
    const runType =
      typeof p.runType === 'string' && (BACKLINK_RUN_TYPES as readonly string[]).includes(p.runType)
        ? (p.runType as BacklinkRunType)
        : null;
    if (!runType) {
      throw new Error('Invalid backlink job payload: runType is missing or unknown');
    }
    const projectId = job.projectId ?? '';
    let runId = typeof p.runId === 'string' ? p.runId : null;
    if (!runId) {
      const config = await deps.configs.findByIdInOrg(p.configId, job.orgId);
      if (!config || config.projectId !== projectId) {
        throw new Error('Backlink configuration not found for scheduled backlink job');
      }
      const created = await deps.analysis.dispatchRun(job.orgId, config, runType);
      runId = created.runId;
    }
    await deps.analysis.execute({
      orgId: job.orgId,
      projectId,
      configId: p.configId,
      runId,
      userId: null,
    });
  };
  for (const jobType of Object.values(BACKLINK_JOB_TYPES)) {
    jobs.registerExecutor(jobType, execute);
  }
}

/**
 * AI visibility run executor (Phase 7). The payload carries configId/runId;
 * org/project come from the job row so a tampered payload cannot cross tenant
 * boundaries. The run row is created by the dispatcher (HTTP or cron) before
 * enqueue, so duplicate deliveries are absorbed by the run-response unique
 * indexes and the JobService lifecycle.
 */
export function registerAiVisibilityExecutor(
  jobs: JobService,
  visibility: {
    execute(input: {
      orgId: string;
      projectId: string;
      configId: string;
      runId: string;
      userId: string | null;
    }): Promise<unknown>;
  },
): void {
  jobs.registerExecutor('ai_visibility.run', async (payload, job) => {
    const p = (payload ?? {}) as { configId?: unknown; runId?: unknown };
    if (typeof p.configId !== 'string' || typeof p.runId !== 'string') {
      throw new Error('Invalid ai_visibility.run payload: configId and runId are required');
    }
    await visibility.execute({
      orgId: job.orgId,
      projectId: job.projectId ?? '',
      configId: p.configId,
      runId: p.runId,
      userId: null,
    });
  });
}

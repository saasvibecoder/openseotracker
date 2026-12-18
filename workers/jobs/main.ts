import type { Env } from '@/lib/env';
import { getEnv } from '@/lib/runtime';
import { buildServices } from '@/server/composition';
import { runCronTasks, type CronTask } from '@/server/jobs/cron';
import { resumeStalledAudits } from '@/server/application/site-audit-jobs';
import { Logger } from '@/server/logging';

/**
 * Jobs worker entrypoint.
 *
 * The queue consumer and cron tasks call the SAME services (built in
 * `composition.ts`) as the HTTP API. Nothing here parses payloads or touches
 * the database directly: JobService owns the lifecycle, and duplicate
 * deliveries are acked without re-execution (idempotency).
 *
 * In development this worker runs as an auxiliary worker next to the Astro
 * app (astro.config.ts). In production it deploys separately —
 * Doc/DEPLOYMENT.md.
 */

const logger = new Logger('info', { worker: 'jobs' });

const CRON_TASKS: CronTask[] = [
  {
    name: 'jobs.requeue_stale',
    run: async (env) => {
      const services = buildServices(env, env.JOBS_QUEUE);
      await services.jobs.requeueStale(15 * 60, logger);
    },
  },
  {
    name: 'site_audit.resume',
    run: async (env) => {
      const services = buildServices(env, env.JOBS_QUEUE);
      const deps = services.siteAuditExecutorDeps;
      if (!deps) return;
      const resumed = await resumeStalledAudits(deps);
      if (resumed > 0) logger.info('site audit resume', { resumed });
    },
  },
  {
    name: 'rank_tracking.dispatch_due',
    run: async (env) => {
      const services = buildServices(env, env.JOBS_QUEUE);
      const result = await services.rankScheduling.dispatchDue(Math.floor(Date.now() / 1000));
      if (result.dispatched > 0) {
        logger.info('rank tracking dispatch', {
          dispatched: result.dispatched,
          configs: result.configs,
        });
      }
    },
  },
  {
    name: 'ai_visibility.dispatch_due',
    run: async (env) => {
      const services = buildServices(env, env.JOBS_QUEUE);
      const result = await services.aiVisibilityScheduling.dispatchDue(
        Math.floor(Date.now() / 1000),
      );
      if (result.dispatched > 0) {
        logger.info('ai visibility dispatch', {
          dispatched: result.dispatched,
          configs: result.configs,
        });
      }
    },
  },
  {
    name: 'backlink.dispatch_due',
    run: async (env) => {
      const services = buildServices(env, env.JOBS_QUEUE);
      const result = await services.backlinkScheduling.dispatchDue(Math.floor(Date.now() / 1000));
      if (result.dispatched > 0) {
        logger.info('backlink dispatch', {
          dispatched: result.dispatched,
          configs: result.configs,
        });
      }
    },
  },
];

export default {
  async queue(batch: MessageBatch, _env: Env, ctx: ExecutionContext): Promise<void> {
    const runtimeEnv = getEnv();
    const services = buildServices(runtimeEnv, runtimeEnv.JOBS_QUEUE);

    await Promise.all(
      batch.messages.map(async (message) => {
        const body = message.body as { jobId?: string } | null;
        if (!body || typeof body.jobId !== 'string') {
          logger.warn('malformed queue message acked', { messageId: String(message.id) });
          message.ack();
          return;
        }
        const result = await services.jobs.handleMessage({ jobId: body.jobId }, logger);
        if (result.verdict === 'retry') {
          message.retry();
        } else {
          message.ack();
        }
        ctx.waitUntil(Promise.resolve());
      }),
    );
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(runCronTasks(CRON_TASKS, env, ctx, logger));
  },
} satisfies ExportedHandler<Env>;

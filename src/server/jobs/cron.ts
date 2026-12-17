import type { Env } from '@/lib/env';

/**
 * Cron conventions (see docs/BACKGROUND-JOBS.md).
 *
 * Cron handlers registered here run inside the jobs worker on its scheduled
 * trigger (every 15 minutes by default). Each task:
 * - is idempotent (a tick may run twice),
 * - receives the runtime env and an execution context,
 * - never throws: failures are logged and left for the next tick.
 */

export interface CronTask {
  name: string;
  run(env: Env, ctx: ExecutionContext, logger: CronLogger): Promise<void>;
}

export interface CronLogger {
  info(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export function runCronTasks(
  tasks: CronTask[],
  env: Env,
  ctx: ExecutionContext,
  logger: CronLogger,
): Promise<void> {
  return Promise.all(
    tasks.map(async (task) => {
      try {
        await task.run(env, ctx, logger);
      } catch (error) {
        logger.error(`cron task failed: ${task.name}`, {
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }),
  ).then(() => undefined);
}

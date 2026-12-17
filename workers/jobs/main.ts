import type { Env } from '@/lib/env';

/**
 * Jobs worker entrypoint.
 *
 * Stage 1 skeleton: handlers log and acknowledge. Stage 7 wires the real
 * job execution pipeline (create -> dispatch -> execute -> retry -> persist)
 * through the shared application services in `src/server`.
 */

export default {
  async queue(batch: MessageBatch, _env: Env, _ctx: ExecutionContext): Promise<void> {
    for (const message of batch.messages) {
      console.warn(`[jobs-worker] received message ${String(message.id)} (skeleton ack)`);
      message.ack();
    }
  },

  async scheduled(
    controller: ScheduledController,
    _env: Env,
    _ctx: ExecutionContext,
  ): Promise<void> {
    console.warn(`[jobs-worker] cron tick ${controller.cron} (skeleton)`);
  },
};

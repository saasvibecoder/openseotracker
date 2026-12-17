/**
 * Queue producer abstraction.
 *
 * Every message carries the job identity so the consumer can correlate the
 * queue message with the `jobs` row and enforce idempotency (Stage 7):
 * duplicate queue deliveries never re-execute an operation.
 */

export interface JobMessage {
  jobId: string;
  orgId: string;
  projectId: string | null;
  type: string;
  idempotencyKey: string | null;
}

export interface JobQueue {
  send(message: JobMessage, options?: { delaySeconds?: number }): Promise<void>;
}

export class CloudflareJobQueue implements JobQueue {
  constructor(private readonly queue: Queue) {}

  async send(message: JobMessage, options?: { delaySeconds?: number }): Promise<void> {
    await this.queue.send(
      message,
      options?.delaySeconds ? { delaySeconds: options.delaySeconds } : undefined,
    );
  }
}

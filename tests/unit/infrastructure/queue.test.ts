import { describe, expect, it, vi } from 'vitest';
import { CloudflareJobQueue } from '@/server/infrastructure/queue';

describe('CloudflareJobQueue', () => {
  it('sends the job envelope', async () => {
    const send = vi.fn(async () => undefined);
    const queue = new CloudflareJobQueue({ send } as unknown as Queue);

    await queue.send({
      jobId: 'j1',
      orgId: 'o1',
      projectId: null,
      type: 'example.ping',
      idempotencyKey: 'example.ping:o1:x',
    });

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ jobId: 'j1', type: 'example.ping' }),
      undefined,
    );
  });

  it('passes delaySeconds only when set', async () => {
    const send = vi.fn(async () => undefined);
    const queue = new CloudflareJobQueue({ send } as unknown as Queue);

    await queue.send({
      jobId: 'j1',
      orgId: 'o1',
      projectId: null,
      type: 't',
      idempotencyKey: null,
    });
    expect(send).toHaveBeenLastCalledWith(expect.anything(), undefined);

    await queue.send(
      { jobId: 'j2', orgId: 'o1', projectId: null, type: 't', idempotencyKey: null },
      { delaySeconds: 30 },
    );
    expect(send).toHaveBeenLastCalledWith(expect.anything(), { delaySeconds: 30 });
  });
});

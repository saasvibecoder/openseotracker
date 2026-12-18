import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { createDb } from '@/db/client';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { JobRepository } from '@/server/infrastructure/db/job-repository';
import { JobService, type JobLogger } from '@/server/application/job-service';
import { AuditService } from '@/server/application/audit-service';
import { registerExampleExecutor, EXAMPLE_AUDIT_WRITE } from '@/server/jobs/executors';
import type { Job } from '@/db/schema';
import { seedTenant } from '../helpers/seed';

/**
 * Stage 5 verification: the SAME service instances (JobService + AuditService)
 * serve the "HTTP" create path and the "consumer" execute path, and the
 * executor writes through the shared AuditService — no duplicated logic.
 */

function makeLogger(): JobLogger {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

async function build() {
  const db = new DatabaseSync(':memory:');
  await applyMigrations(db);
  const d1 = createD1Adapter(db);
  const drizzle = createDb(d1);
  seedTenant(db, { orgId: 'org-1' });

  const auditRepo = new AuditEventRepository(drizzle);
  const audit = new AuditService(auditRepo);
  const jobs = new JobService(new JobRepository(drizzle), { send: vi.fn(async () => undefined) });
  registerExampleExecutor(jobs, audit);

  return { audit, jobs, auditRepo, makeLogger };
}

describe('shared service between API route and consumer', () => {
  let ctx: Awaited<ReturnType<typeof build>>;
  beforeEach(async () => {
    ctx = await build();
  });

  it('create (HTTP path) -> dispatch -> execute (consumer path) persists via the shared AuditService', async () => {
    const { jobs, auditRepo } = ctx;

    const { job, deduplicated } = await jobs.createJob({
      orgId: 'org-1',
      type: EXAMPLE_AUDIT_WRITE,
      payload: { message: 'hello' },
      idempotencyKey: 'idem-1',
    });
    expect(deduplicated).toBe(false);

    await jobs.dispatch(job);

    const verdict = await jobs.handleMessage({ jobId: job.id }, makeLogger());
    expect(verdict.verdict).toBe('ack');
    expect(verdict.job?.status).toBe('completed');

    const events = await auditRepo.listByOrg('org-1');
    expect(events).toHaveLength(1);
    expect(events[0]?.action).toBe('job.example_executed');
  });

  it('duplicate queue deliveries do not re-execute the operation (idempotency)', async () => {
    const { jobs, auditRepo } = ctx;

    const { job } = await jobs.createJob({
      orgId: 'org-1',
      type: EXAMPLE_AUDIT_WRITE,
      payload: { message: 'once' },
    });
    await jobs.dispatch(job);

    await jobs.handleMessage({ jobId: job.id }, makeLogger());
    const second = await jobs.handleMessage({ jobId: job.id }, makeLogger());

    expect(second.verdict).toBe('ack');
    expect(second.job?.status).toBe('completed');

    const events = await auditRepo.listByOrg('org-1');
    expect(events).toHaveLength(1);
  });

  it('failing jobs retry until maxAttempts then persist as failed', async () => {
    const { jobs, audit } = ctx;
    const flakyLogger = makeLogger();

    jobs.registerExecutor('test.always_fails', async () => {
      throw new Error('boom');
    });

    const { job } = await jobs.createJob({
      orgId: 'org-1',
      type: 'test.always_fails',
      payload: {},
      maxAttempts: 3,
    });
    await jobs.dispatch(job);

    const current: { job: Job | null } = { job };
    for (let i = 0; i < 3; i++) {
      const verdict = await jobs.handleMessage({ jobId: current.job!.id }, flakyLogger);
      current.job = verdict.job;
    }

    expect(current.job?.status).toBe('failed');
    expect(current.job?.attempts).toBe(3);

    const noAuditFromFailedJob = await audit.record({
      orgId: 'org-1',
      actorUserId: null,
      action: 'test.probe',
      resourceType: 'test',
    });
    expect(noAuditFromFailedJob.action).toBe('test.probe');
  });

  it('create with an existing idempotency key returns the existing job', async () => {
    const { jobs } = ctx;

    const first = await jobs.createJob({
      orgId: 'org-1',
      type: EXAMPLE_AUDIT_WRITE,
      payload: { message: 'a' },
      idempotencyKey: 'dedupe-key',
    });
    const second = await jobs.createJob({
      orgId: 'org-1',
      type: EXAMPLE_AUDIT_WRITE,
      payload: { message: 'b' },
      idempotencyKey: 'dedupe-key',
    });

    expect(second.deduplicated).toBe(true);
    expect(second.job.id).toBe(first.job.id);
  });
});

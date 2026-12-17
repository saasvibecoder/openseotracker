import { createDb } from '@/db/client';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { JobRepository } from '@/server/infrastructure/db/job-repository';
import {
  MembershipRepository,
  OrganizationRepository,
  SessionRepository,
  UserRepository,
} from '@/server/infrastructure/db/tenant-repositories';
import { AuditService } from '@/server/application/audit-service';
import { AuthService } from '@/server/application/auth-service';
import { JobService } from '@/server/application/job-service';
import { registerAllExecutors } from '@/server/jobs/executors';
import { KvRateLimiter } from '@/server/security/rate-limit';
import type { RuntimeEnv } from '@/lib/env';

/**
 * Composition root. The ONLY module that wires infrastructure to services.
 * HTTP handlers, the jobs worker, and tests all build their dependencies
 * here so the exact same service code serves every entrypoint.
 */

export interface Services {
  audit: AuditService;
  auditEvents: AuditEventRepository;
  auth: AuthService;
  jobs: JobService;
  rateLimiter: KvRateLimiter;
}

export function buildServices(env: RuntimeEnv, queue: Queue): Services {
  const db = createDb(env.DB);

  const auditEvents = new AuditEventRepository(db);
  const audit = new AuditService(auditEvents);

  const auth = new AuthService(
    new UserRepository(db),
    new SessionRepository(db),
    new OrganizationRepository(db),
    new MembershipRepository(db),
    audit,
  );

  const jobs = new JobService(new JobRepository(db), {
    send: async (message, options) => {
      await queue.send(
        message,
        options?.delaySeconds ? { delaySeconds: options.delaySeconds } : undefined,
      );
    },
  });
  registerAllExecutors(jobs, audit);

  const rateLimiter = new KvRateLimiter(env.CACHE);

  return { audit, auditEvents, auth, jobs, rateLimiter };
}

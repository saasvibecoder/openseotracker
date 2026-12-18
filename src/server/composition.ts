import { createDb } from '@/db/client';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { JobRepository } from '@/server/infrastructure/db/job-repository';
import {
  MembershipRepository,
  ProjectRepository,
  OrganizationRepository,
  SessionRepository,
  UserRepository,
} from '@/server/infrastructure/db/tenant-repositories';
import {
  KeywordResearchRepository,
  ProviderUsageRepository,
  ResearchExportRepository,
} from '@/server/infrastructure/db/keyword-research-repository';
import { AuditService } from '@/server/application/audit-service';
import { AuthService } from '@/server/application/auth-service';
import { JobService } from '@/server/application/job-service';
import { OrganizationService } from '@/server/application/organization-service';
import { ProjectService } from '@/server/application/project-service';
import {
  KeywordResearchService,
  ProviderUsageService,
  ResearchHistoryService,
} from '@/server/application/keyword-research-service';
import { KeywordExportService } from '@/server/application/keyword-export-service';
import { DataForSEOProvider } from '@/server/providers/dataforseo/provider';
import type { KeywordResearchProvider } from '@/server/providers/types';
import { registerAllExecutors } from '@/server/jobs/executors';
import { KvRateLimiter } from '@/server/security/rate-limit';
import { R2Storage } from '@/server/infrastructure/storage';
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
  organizations: OrganizationService;
  projects: ProjectService;
  rateLimiter: KvRateLimiter;
  keywordResearch: KeywordResearchService;
  researchHistory: ResearchHistoryService;
  keywordExport: KeywordExportService;
  providerUsage: ProviderUsageService;
  providerTest: KeywordResearchProvider | null;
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

  const organizations = new OrganizationService(
    new OrganizationRepository(db),
    new MembershipRepository(db),
    audit,
  );
  const projects = new ProjectService(new ProjectRepository(db), audit);

  const keywordResearches = new KeywordResearchRepository(db);
  const providerUsage = new ProviderUsageRepository(db);
  const researchExports = new ResearchExportRepository(db);
  const storage = new R2Storage(env.STORAGE);

  const provider = buildKeywordResearchProvider(env);

  const keywordResearch = new KeywordResearchService(
    provider,
    keywordResearches,
    providerUsage,
    projects,
  );
  const researchHistory = new ResearchHistoryService(keywordResearches, projects);
  const keywordExport = new KeywordExportService(keywordResearches, researchExports, storage);
  const usageService = new ProviderUsageService(providerUsage);

  return {
    audit,
    auditEvents,
    auth,
    jobs,
    organizations,
    projects,
    rateLimiter,
    keywordResearch,
    researchHistory,
    keywordExport,
    providerUsage: usageService,
    providerTest: provider,
  };
}

/**
 * Builds the DataForSEO adapter when both credentials are configured.
 * Returns null otherwise: services then fail requests with a safe
 * "provider not configured" error instead of attempting provider calls.
 */
export function buildKeywordResearchProvider(
  env: Pick<RuntimeEnv, 'DATAFORSEO_LOGIN' | 'DATAFORSEO_PASSWORD'>,
): DataForSEOProvider | null {
  const login = env.DATAFORSEO_LOGIN;
  const password = env.DATAFORSEO_PASSWORD;
  if (!login || !password) return null;
  return new DataForSEOProvider({ login, password });
}

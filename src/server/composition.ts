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
import {
  CompetitorService,
  RankAlertService,
  RankAnalyticsService,
  RankCheckService,
  RankConfigService,
  RankExportService,
  RankSchedulingService,
  TrackedKeywordService,
} from '@/server/application/rank-tracking-service';
import {
  CompetitorConfigService,
  CompetitorDomainService,
  CompetitorOpportunityService,
  CompetitorRunLauncher,
  CompetitorRunService,
} from '@/server/application/competitor-analysis-service';
import {
  CompetitorExportDownloadService,
  registerCompetitorAnalysisExecutors,
} from '@/server/application/competitor-analysis-jobs';
import {
  AnalysisRunRepository,
  CompetitorConfigRepository,
  CompetitorDomainRepository,
  CompetitorExportRepository,
  DiscoveryResultRepository,
  DiscoveryRunRepository,
  DomainSnapshotRepository,
  GapRepository,
  KeywordSnapshotRepository,
  OpportunityRepository,
} from '@/server/infrastructure/db/competitor-analysis-repository';
import type { CompetitorAnalysisProvider } from '@/server/providers/types';
import {
  registerAiVisibilityExecutor,
  registerBacklinkExecutors,
  registerRankCheckExecutor,
} from '@/server/jobs/executors';
import { AiProviderService } from '@/server/application/ai-provider-service';
import {
  AiVisibilityAnalyticsService,
  AiVisibilityCompetitorService,
  AiVisibilityConfigService,
  AiVisibilityPromptService,
  AiVisibilityRunService,
  AiVisibilitySchedulingService,
} from '@/server/application/ai-visibility-service';
import { AiAssistantService } from '@/server/application/ai-assistant-service';
import { McpService } from '@/server/application/mcp-service';
import { BillingService } from '@/server/application/billing-service';
import { UsageService } from '@/server/application/usage-service';
import {
  BillingCustomerRepository,
  BillingEventRepository,
  BillingPlanRepository,
  InvoiceRepository,
  SubscriptionRepository,
  UsageCounterRepository,
  UsageReservationRepository,
} from '@/server/infrastructure/db/billing-repository';
import { buildBillingProvider, type BillingProvider } from '@/server/billing/stripe';
import {
  AiConversationRepository,
  AiMessageRepository,
  AiProviderConfigRepository,
  AiVisibilityCitationRepository,
  AiVisibilityCompetitorRepository,
  AiVisibilityConfigRepository,
  AiVisibilityMentionRepository,
  AiVisibilityPromptRepository,
  AiVisibilityResponseRepository,
  AiVisibilityRunRepository,
  AiVisibilityScheduleRepository,
  McpApiKeyRepository,
} from '@/server/infrastructure/db/ai-repository';
import {
  BacklinkAlertService,
  BacklinkAnalysisService,
  BacklinkCompetitorService,
  BacklinkConfigService,
  BacklinkExportService,
  BacklinkOpportunityService,
  BacklinkQueryService,
  BacklinkSchedulingService,
} from '@/server/application/backlink-service';
import {
  AnchorTextRepository,
  BacklinkAlertRepository,
  BacklinkCompetitorRepository,
  BacklinkConfigRepository,
  BacklinkExportRepository,
  BacklinkGapRepository,
  BacklinkOpportunityRepository,
  BacklinkProviderHistoryRepository,
  BacklinkRecordRepository,
  BacklinkRunRepository,
  BacklinkScheduleRepository,
  BacklinkSummaryRepository,
  ReferringDomainRepository,
} from '@/server/infrastructure/db/backlink-repository';
import {
  SiteAuditConfigService,
  SiteAuditIssueService,
  SiteAuditQueryService,
  SiteAuditReportService,
  SiteAuditRunService,
} from '@/server/application/site-audit-service';
import {
  registerSiteAuditExecutors,
  type SiteAuditExecutorDeps,
} from '@/server/application/site-audit-jobs';
import { SiteCrawler, type FetchFn } from '@/server/infrastructure/crawler/crawler';
import type { SitemapFetcher } from '@/server/infrastructure/crawler/sitemap';
import {
  SiteAuditConfigRepository,
  SiteAuditIssueRepository,
  SiteAuditLinkRepository,
  SiteAuditPageRepository,
  SiteAuditReportRepository,
  SiteAuditRunRepository,
  SiteAuditSitemapRepository,
} from '@/server/infrastructure/db/site-audit-repository';
import {
  RankAlertRepository,
  RankExportRepository,
  RankScheduleRepository,
  RankSnapshotRepository,
  RankTrackingConfigRepository,
  TrackedCompetitorRepository,
  TrackedKeywordRepository,
} from '@/server/infrastructure/db/rank-tracking-repository';
import { DataForSEOProvider } from '@/server/providers/dataforseo/provider';
import type { BacklinksProvider, KeywordResearchProvider } from '@/server/providers/types';
import { registerAllExecutors } from '@/server/jobs/executors';
import { KvCache } from '@/server/infrastructure/cache';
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
  rankConfigs: RankConfigService;
  rankKeywords: TrackedKeywordService;
  rankCheck: RankCheckService;
  rankScheduling: RankSchedulingService;
  rankAnalytics: RankAnalyticsService;
  rankCompetitors: CompetitorService;
  rankAlerts: RankAlertService;
  rankExports: RankExportService;
  competitorConfigs: CompetitorConfigService;
  competitorDomains: CompetitorDomainService;
  competitorLauncher: CompetitorRunLauncher;
  competitorRuns: CompetitorRunService;
  competitorOpportunities: CompetitorOpportunityService;
  competitorExportDownload: CompetitorExportDownloadService;
  siteAuditConfigs: SiteAuditConfigService;
  siteAuditRuns: SiteAuditRunService;
  siteAuditQueries: SiteAuditQueryService;
  siteAuditIssues: SiteAuditIssueService;
  siteAuditReports: SiteAuditReportService;
  siteAuditExecutorDeps: SiteAuditExecutorDeps | null;
  backlinkConfigs: BacklinkConfigService;
  backlinkAnalysis: BacklinkAnalysisService;
  backlinkQueries: BacklinkQueryService;
  backlinkCompetitors: BacklinkCompetitorService;
  backlinkOpportunities: BacklinkOpportunityService;
  backlinkAlerts: BacklinkAlertService;
  backlinkExports: BacklinkExportService;
  backlinkScheduling: BacklinkSchedulingService;
  aiProviders: AiProviderService;
  aiVisibilityConfigs: AiVisibilityConfigService;
  aiVisibilityPrompts: AiVisibilityPromptService;
  aiVisibilityCompetitors: AiVisibilityCompetitorService;
  aiVisibilityRuns: AiVisibilityRunService;
  aiVisibilityAnalytics: AiVisibilityAnalyticsService;
  aiVisibilityScheduling: AiVisibilitySchedulingService;
  aiAssistant: AiAssistantService;
  mcp: McpService;
  billing: BillingService;
  usage: UsageService;
  billingWebhookVerifier: BillingProvider | null;
}

export function buildServices(env: RuntimeEnv, queue: Queue): Services {
  const db = createDb(env.DB);

  const auditEvents = new AuditEventRepository(db);
  const audit = new AuditService(auditEvents);

  const billingProvider = buildBillingProvider({
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET,
  });
  let planPriceIds: Record<string, { monthly?: string; yearly?: string }> = {};
  try {
    planPriceIds = JSON.parse(env.PLAN_PRICE_IDS || '{}') as typeof planPriceIds;
  } catch {
    planPriceIds = {};
  }
  const billingRepos = {
    plans: new BillingPlanRepository(db),
    subscriptions: new SubscriptionRepository(db),
    customers: new BillingCustomerRepository(db),
    invoices: new InvoiceRepository(db),
    events: new BillingEventRepository(db),
    counters: new UsageCounterRepository(db),
    reservations: new UsageReservationRepository(db),
  };
  const billing = new BillingService(
    billingRepos.plans,
    billingRepos.subscriptions,
    billingRepos.customers,
    billingRepos.invoices,
    billingRepos.events,
    audit,
    billingProvider,
    planPriceIds,
  );
  const usage = new UsageService(
    billingRepos.plans,
    billingRepos.subscriptions,
    billingRepos.counters,
    billingRepos.reservations,
  );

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
  const projects = new ProjectService(new ProjectRepository(db), audit, usage);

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

  const rankConfigsRepo = new RankTrackingConfigRepository(db);
  const rankKeywordsRepo = new TrackedKeywordRepository(db);
  const rankSnapshotsRepo = new RankSnapshotRepository(db);
  const rankCompetitorsRepo = new TrackedCompetitorRepository(db);
  const rankAlertsRepo = new RankAlertRepository(db);
  const rankSchedulesRepo = new RankScheduleRepository(db);
  const rankExportsRepo = new RankExportRepository(db);

  const rankCheck = new RankCheckService(
    provider,
    rankConfigsRepo,
    rankKeywordsRepo,
    rankSnapshotsRepo,
    rankCompetitorsRepo,
    rankAlertsRepo,
    providerUsage,
    usage,
  );
  registerRankCheckExecutor(jobs, rankCheck);

  const rankConfigs = new RankConfigService(rankConfigsRepo, rankSchedulesRepo, projects);
  const rankKeywords = new TrackedKeywordService(
    rankConfigsRepo,
    rankKeywordsRepo,
    rankSnapshotsRepo,
    keywordResearches,
    projects,
    usage,
  );
  const rankScheduling = new RankSchedulingService(
    rankConfigsRepo,
    rankKeywordsRepo,
    rankSchedulesRepo,
    jobs,
  );
  const rankAnalytics = new RankAnalyticsService(
    rankConfigsRepo,
    rankKeywordsRepo,
    rankSnapshotsRepo,
  );
  const rankCompetitors = new CompetitorService(
    rankConfigsRepo,
    rankCompetitorsRepo,
    rankSnapshotsRepo,
  );
  const rankAlerts = new RankAlertService(rankConfigsRepo, rankAlertsRepo);
  const rankExports = new RankExportService(
    rankConfigsRepo,
    rankKeywordsRepo,
    rankSnapshotsRepo,
    rankExportsRepo,
    storage,
  );

  // --- Phase 5: site audits -------------------------------------------------
  const auditConfigsRepo = new SiteAuditConfigRepository(db);
  const auditRunsRepo = new SiteAuditRunRepository(db);
  const auditPagesRepo = new SiteAuditPageRepository(db);
  const auditIssuesRepo = new SiteAuditIssueRepository(db);
  const auditLinksRepo = new SiteAuditLinkRepository(db);
  const auditSitemapsRepo = new SiteAuditSitemapRepository(db);
  const auditReportsRepo = new SiteAuditReportRepository(db);

  const pageFetch: FetchFn = (url, init) => fetch(url, init);
  const rawFetch: SitemapFetcher = async (url) => {
    const response = await fetch(url, { redirect: 'manual' });
    let body: string | null = null;
    if (response.status >= 200 && response.status < 300) {
      const buffer = await response.arrayBuffer();
      body = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    }
    return { status: response.status, body, isGzip: false };
  };

  const siteAuditCrawler = new SiteCrawler(pageFetch);
  const siteAuditPipeline = {
    configs: auditConfigsRepo,
    runs: auditRunsRepo,
    pages: auditPagesRepo,
    issues: auditIssuesRepo,
    links: auditLinksRepo,
    sitemaps: auditSitemapsRepo,
    reports: auditReportsRepo,
    jobs,
  };
  const siteAuditDeps: SiteAuditExecutorDeps = {
    pipeline: siteAuditPipeline,
    crawler: siteAuditCrawler,
    fetchRaw: rawFetch,
    securityOptions: () => ({}),
    storage,
  };
  registerSiteAuditExecutors(jobs, siteAuditDeps);

  const siteAuditConfigs = new SiteAuditConfigService(auditConfigsRepo, projects);
  const siteAuditRuns = new SiteAuditRunService(
    auditRunsRepo,
    auditConfigsRepo,
    auditPagesRepo,
    jobs,
    projects,
  );
  const siteAuditQueries = new SiteAuditQueryService(
    auditRunsRepo,
    auditPagesRepo,
    auditIssuesRepo,
    auditLinksRepo,
    auditSitemapsRepo,
    auditReportsRepo,
    auditConfigsRepo,
  );
  const siteAuditIssues = new SiteAuditIssueService(auditIssuesRepo, projects);
  const siteAuditReports = new SiteAuditReportService(auditReportsRepo, auditRunsRepo, jobs);

  // --- Phase 6: backlink analysis -------------------------------------------
  const backlinkConfigsRepo = new BacklinkConfigRepository(db);
  const backlinkRunsRepo = new BacklinkRunRepository(db);
  const backlinkSummariesRepo = new BacklinkSummaryRepository(db);
  const backlinkRecordsRepo = new BacklinkRecordRepository(db);
  const backlinkReferringRepo = new ReferringDomainRepository(db);
  const backlinkAnchorsRepo = new AnchorTextRepository(db);
  const backlinkCompetitorsRepo = new BacklinkCompetitorRepository(db);
  const backlinkGapsRepo = new BacklinkGapRepository(db);
  const backlinkOpportunitiesRepo = new BacklinkOpportunityRepository(db);
  const backlinkSchedulesRepo = new BacklinkScheduleRepository(db);
  const backlinkAlertsRepo = new BacklinkAlertRepository(db);
  const backlinkExportsRepo = new BacklinkExportRepository(db);
  const backlinkHistoryRepo = new BacklinkProviderHistoryRepository(db);

  // The Phase 2 DataForSEO provider implements both KeywordResearchProvider
  // and BacklinksProvider: one HTTP client, one auth path, one usage stream.
  const backlinkProvider: BacklinksProvider | null = provider;

  const backlinkAnalysis = new BacklinkAnalysisService(
    {
      provider: backlinkProvider,
      configs: backlinkConfigsRepo,
      runs: backlinkRunsRepo,
      summaries: backlinkSummariesRepo,
      records: backlinkRecordsRepo,
      referring: backlinkReferringRepo,
      anchors: backlinkAnchorsRepo,
      competitors: backlinkCompetitorsRepo,
      gaps: backlinkGapsRepo,
      opportunities: backlinkOpportunitiesRepo,
      schedules: backlinkSchedulesRepo,
      alerts: backlinkAlertsRepo,
      history: backlinkHistoryRepo,
      usage: providerUsage,
      projects,
    },
    jobs,
  );
  registerBacklinkExecutors(jobs, {
    analysis: backlinkAnalysis,
    configs: backlinkConfigsRepo,
  });

  const backlinkConfigs = new BacklinkConfigService(
    backlinkConfigsRepo,
    backlinkSchedulesRepo,
    projects,
  );
  const backlinkQueries = new BacklinkQueryService(
    backlinkConfigsRepo,
    backlinkRunsRepo,
    backlinkSummariesRepo,
    backlinkRecordsRepo,
    backlinkReferringRepo,
    backlinkAnchorsRepo,
    backlinkHistoryRepo,
    backlinkGapsRepo,
    projects,
  );
  const backlinkCompetitors = new BacklinkCompetitorService(
    backlinkConfigsRepo,
    backlinkCompetitorsRepo,
    projects,
  );
  const backlinkOpportunities = new BacklinkOpportunityService(
    backlinkConfigsRepo,
    backlinkOpportunitiesRepo,
    projects,
  );
  const backlinkAlerts = new BacklinkAlertService(
    backlinkConfigsRepo,
    backlinkAlertsRepo,
    projects,
  );
  const backlinkExports = new BacklinkExportService(
    backlinkConfigsRepo,
    backlinkRecordsRepo,
    backlinkReferringRepo,
    backlinkAnchorsRepo,
    backlinkGapsRepo,
    backlinkOpportunitiesRepo,
    backlinkExportsRepo,
    storage,
    projects,
  );
  const backlinkScheduling = new BacklinkSchedulingService(
    backlinkConfigsRepo,
    backlinkSchedulesRepo,
    jobs,
  );

  // --- Phase 7: AI provider layer, AI visibility, assistant, MCP -------------
  const aiProviderConfigsRepo = new AiProviderConfigRepository(db);
  const aiProviders = new AiProviderService({
    providerConfigs: aiProviderConfigsRepo,
    encryptionKey: env.ENCRYPTION_KEY,
  });

  const aiConfigRepo = new AiVisibilityConfigRepository(db);
  const aiPromptRepo = new AiVisibilityPromptRepository(db);
  const aiRunRepo = new AiVisibilityRunRepository(db);
  const aiResponseRepo = new AiVisibilityResponseRepository(db);
  const aiMentionRepo = new AiVisibilityMentionRepository(db);
  const aiCitationRepo = new AiVisibilityCitationRepository(db);
  const aiCompetitorRepo = new AiVisibilityCompetitorRepository(db);
  const aiScheduleRepo = new AiVisibilityScheduleRepository(db);

  const aiVisibilityConfigs = new AiVisibilityConfigService(aiConfigRepo, aiScheduleRepo, projects);
  const aiVisibilityPrompts = new AiVisibilityPromptService(aiConfigRepo, aiPromptRepo);
  const aiVisibilityCompetitors = new AiVisibilityCompetitorService(aiConfigRepo, aiCompetitorRepo);
  const aiVisibilityRuns = new AiVisibilityRunService(
    aiConfigRepo,
    aiPromptRepo,
    aiCompetitorRepo,
    aiRunRepo,
    aiResponseRepo,
    aiMentionRepo,
    aiCitationRepo,
    providerUsage,
    aiProviders,
    jobs,
  );
  registerAiVisibilityExecutor(jobs, aiVisibilityRuns);
  const aiVisibilityAnalytics = new AiVisibilityAnalyticsService(
    aiConfigRepo,
    aiPromptRepo,
    aiCompetitorRepo,
    aiRunRepo,
    aiResponseRepo,
    aiMentionRepo,
    aiCitationRepo,
  );
  const aiVisibilityScheduling = new AiVisibilitySchedulingService(
    aiConfigRepo,
    aiPromptRepo,
    aiScheduleRepo,
    aiRunRepo,
    jobs,
  );

  const aiAssistant = new AiAssistantService(
    new AiConversationRepository(db),
    new AiMessageRepository(db),
    aiProviders,
    {
      projects,
      rankConfigs,
      rankAnalytics,
      backlinkConfigs,
      backlinkAnalysis,
      siteAuditConfigs,
      siteAuditQueries,
      aiVisibilityConfigs,
      aiVisibilityAnalytics,
      keywordResearch: researchHistory,
    },
  );

  const mcp = new McpService(new McpApiKeyRepository(db), aiRunRepo);

  // --- Phase 4: competitor analysis (DataForSEO Labs) ------------------------
  const competitorProvider: CompetitorAnalysisProvider | null = provider
    ? (provider as unknown as CompetitorAnalysisProvider)
    : null;
  const competitorDeps = {
    provider: competitorProvider,
    configs: new CompetitorConfigRepository(db),
    domains: new CompetitorDomainRepository(db),
    discoveryRuns: new DiscoveryRunRepository(db),
    discoveryResults: new DiscoveryResultRepository(db),
    domainSnapshots: new DomainSnapshotRepository(db),
    keywordSnapshots: new KeywordSnapshotRepository(db),
    runs: new AnalysisRunRepository(db),
    gaps: new GapRepository(db),
    opportunities: new OpportunityRepository(db),
    exports: new CompetitorExportRepository(db),
    usage: providerUsage,
    cache: new KvCache(env.CACHE),
    storage,
  };
  registerCompetitorAnalysisExecutors(jobs, competitorDeps);

  const competitorConfigs = new CompetitorConfigService(competitorDeps.configs, projects);
  const competitorDomains = new CompetitorDomainService(
    competitorDeps.configs,
    competitorDeps.domains,
    competitorDeps.discoveryResults,
    projects,
  );
  const competitorLauncher = new CompetitorRunLauncher(
    competitorDeps.configs,
    competitorDeps.domains,
    competitorDeps.runs,
    competitorDeps.discoveryRuns,
    competitorDeps.exports,
    jobs,
    projects,
  );
  const competitorRuns = new CompetitorRunService(
    competitorDeps.configs,
    competitorDeps.runs,
    competitorDeps.discoveryRuns,
    competitorDeps.discoveryResults,
    competitorDeps.domainSnapshots,
    competitorDeps.gaps,
  );
  const competitorOpportunities = new CompetitorOpportunityService(
    competitorDeps.configs,
    competitorDeps.opportunities,
  );
  const competitorExportDownload = new CompetitorExportDownloadService(competitorDeps);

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
    rankConfigs,
    rankKeywords,
    rankCheck,
    rankScheduling,
    rankAnalytics,
    rankCompetitors,
    rankAlerts,
    rankExports,
    competitorConfigs,
    competitorDomains,
    competitorLauncher,
    competitorRuns,
    competitorOpportunities,
    competitorExportDownload,
    siteAuditConfigs,
    siteAuditRuns,
    siteAuditQueries,
    siteAuditIssues,
    siteAuditReports,
    siteAuditExecutorDeps: siteAuditDeps,
    backlinkConfigs,
    backlinkAnalysis,
    backlinkQueries,
    backlinkCompetitors,
    backlinkOpportunities,
    backlinkAlerts,
    backlinkExports,
    backlinkScheduling,
    aiProviders,
    aiVisibilityConfigs,
    aiVisibilityPrompts,
    aiVisibilityCompetitors,
    aiVisibilityRuns,
    aiVisibilityAnalytics,
    aiVisibilityScheduling,
    aiAssistant,
    mcp,
    billing,
    usage,
    billingWebhookVerifier: billingProvider,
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

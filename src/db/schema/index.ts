import type {
  aiConversations,
  aiMessages,
  aiProviderConfigs,
  aiVisibilityCitations,
  aiVisibilityCompetitors,
  aiVisibilityConfigs,
  aiVisibilityMentions,
  aiVisibilityPrompts,
  aiVisibilityResponses,
  aiVisibilityRuns,
  aiVisibilitySchedules,
  anchorTextSnapshots,
  auditEvents,
  backlinkAlertEvents,
  backlinkAlertRules,
  backlinkAnalysisRuns,
  backlinkCompetitorProfiles,
  backlinkConfigs,
  backlinkExports,
  backlinkGapSnapshots,
  backlinkOpportunities,
  backlinkProviderHistory,
  backlinkSummarySnapshots,
  backlinkTrackingSchedules,
  backlinks,
  billingCustomers,
  competitorAnalysisConfigs,
  competitorAnalysisRuns,
  competitorDiscoveryResults,
  competitorDiscoveryRuns,
  competitorDomains,
  competitorDomainSnapshots,
  competitorExports,
  competitorKeywordGaps,
  competitorKeywordSnapshots,
  competitorOpportunities,
  billingEvents,
  invitations,
  invoices,
  jobs,
  keywordMetricsSnapshots,
  keywordResearches,
  keywordResults,
  mcpApiKeys,
  memberships,
  organizations,
  projects,
  providerUsageEvents,
  rankAlertEvents,
  rankAlertRules,
  rankExports,
  rankSerpItems,
  rankSnapshots,
  rankTrackingConfigs,
  rankTrackingSchedules,
  referringDomains,
  researchExports,
  serpItems,
  serpSnapshots,
  sessions,
  siteAuditConfigs,
  siteAuditIssues,
  siteAuditLinks,
  siteAuditPages,
  siteAuditReports,
  siteAuditRuns,
  siteAuditSitemaps,
  subscriptionPlans,
  subscriptions,
  trackedCompetitors,
  trackedKeywords,
  usageCounters,
  usageEvents,
  usageReservations,
  users,
} from './tables';

export * from './tables';

export type User = typeof users.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type Organization = typeof organizations.$inferSelect;
export type Membership = typeof memberships.$inferSelect;
export type Project = typeof projects.$inferSelect;
export type Invitation = typeof invitations.$inferSelect;
export type AuditEvent = typeof auditEvents.$inferSelect;
export type NewAuditEvent = typeof auditEvents.$inferInsert;
export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type UsageEvent = typeof usageEvents.$inferSelect;

export type JobStatus = (typeof jobs.$inferSelect)['status'];

export type KeywordResearch = typeof keywordResearches.$inferSelect;
export type KeywordResult = typeof keywordResults.$inferSelect;
export type KeywordMetricsSnapshot = typeof keywordMetricsSnapshots.$inferSelect;
export type SerpSnapshot = typeof serpSnapshots.$inferSelect;
export type SerpItem = typeof serpItems.$inferSelect;
export type ProviderUsageEvent = typeof providerUsageEvents.$inferSelect;
export type ResearchExport = typeof researchExports.$inferSelect;

export type RankTrackingConfig = typeof rankTrackingConfigs.$inferSelect;
export type TrackedKeyword = typeof trackedKeywords.$inferSelect;
export type RankSnapshot = typeof rankSnapshots.$inferSelect;
export type RankSerpItem = typeof rankSerpItems.$inferSelect;
export type TrackedCompetitor = typeof trackedCompetitors.$inferSelect;
export type RankAlertRule = typeof rankAlertRules.$inferSelect;
export type RankAlertEvent = typeof rankAlertEvents.$inferSelect;
export type RankTrackingSchedule = typeof rankTrackingSchedules.$inferSelect;
export type RankExport = typeof rankExports.$inferSelect;

export type SiteAuditConfig = typeof siteAuditConfigs.$inferSelect;
export type SiteAuditRun = typeof siteAuditRuns.$inferSelect;
export type SiteAuditPage = typeof siteAuditPages.$inferSelect;
export type SiteAuditIssue = typeof siteAuditIssues.$inferSelect;
export type SiteAuditLink = typeof siteAuditLinks.$inferSelect;
export type SiteAuditSitemap = typeof siteAuditSitemaps.$inferSelect;
export type SiteAuditReport = typeof siteAuditReports.$inferSelect;

export type BacklinkConfig = typeof backlinkConfigs.$inferSelect;
export type BacklinkAnalysisRun = typeof backlinkAnalysisRuns.$inferSelect;
export type BacklinkSummarySnapshot = typeof backlinkSummarySnapshots.$inferSelect;
export type Backlink = typeof backlinks.$inferSelect;
export type ReferringDomain = typeof referringDomains.$inferSelect;
export type AnchorTextSnapshot = typeof anchorTextSnapshots.$inferSelect;
export type BacklinkCompetitorProfile = typeof backlinkCompetitorProfiles.$inferSelect;
export type BacklinkGapSnapshot = typeof backlinkGapSnapshots.$inferSelect;
export type BacklinkOpportunity = typeof backlinkOpportunities.$inferSelect;
export type BacklinkTrackingSchedule = typeof backlinkTrackingSchedules.$inferSelect;
export type BacklinkAlertRule = typeof backlinkAlertRules.$inferSelect;
export type BacklinkAlertEvent = typeof backlinkAlertEvents.$inferSelect;
export type BacklinkExport = typeof backlinkExports.$inferSelect;
export type BacklinkProviderHistory = typeof backlinkProviderHistory.$inferSelect;

export type AiProviderConfig = typeof aiProviderConfigs.$inferSelect;
export type AiVisibilityConfig = typeof aiVisibilityConfigs.$inferSelect;
export type AiVisibilityPrompt = typeof aiVisibilityPrompts.$inferSelect;
export type AiVisibilityRun = typeof aiVisibilityRuns.$inferSelect;
export type AiVisibilityResponse = typeof aiVisibilityResponses.$inferSelect;
export type AiVisibilityMention = typeof aiVisibilityMentions.$inferSelect;
export type AiVisibilityCitation = typeof aiVisibilityCitations.$inferSelect;
export type AiVisibilityCompetitor = typeof aiVisibilityCompetitors.$inferSelect;
export type AiVisibilitySchedule = typeof aiVisibilitySchedules.$inferSelect;
export type AiConversation = typeof aiConversations.$inferSelect;
export type AiMessage = typeof aiMessages.$inferSelect;
export type McpApiKey = typeof mcpApiKeys.$inferSelect;
export type SubscriptionPlan = typeof subscriptionPlans.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type BillingCustomer = typeof billingCustomers.$inferSelect;
export type Invoice = typeof invoices.$inferSelect;
export type BillingEvent = typeof billingEvents.$inferSelect;
export type UsageCounter = typeof usageCounters.$inferSelect;
export type UsageReservation = typeof usageReservations.$inferSelect;

export type CompetitorAnalysisConfig = typeof competitorAnalysisConfigs.$inferSelect;
export type CompetitorDomain = typeof competitorDomains.$inferSelect;
export type CompetitorDiscoveryRun = typeof competitorDiscoveryRuns.$inferSelect;
export type CompetitorDiscoveryResult = typeof competitorDiscoveryResults.$inferSelect;
export type CompetitorDomainSnapshot = typeof competitorDomainSnapshots.$inferSelect;
export type CompetitorKeywordSnapshot = typeof competitorKeywordSnapshots.$inferSelect;
export type CompetitorAnalysisRun = typeof competitorAnalysisRuns.$inferSelect;
export type CompetitorKeywordGap = typeof competitorKeywordGaps.$inferSelect;
export type CompetitorOpportunity = typeof competitorOpportunities.$inferSelect;
export type CompetitorExport = typeof competitorExports.$inferSelect;

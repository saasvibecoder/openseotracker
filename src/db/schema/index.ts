import type {
  users,
  sessions,
  organizations,
  memberships,
  projects,
  invitations,
  auditEvents,
  jobs,
  usageEvents,
  keywordResearches,
  keywordResults,
  keywordMetricsSnapshots,
  serpSnapshots,
  serpItems,
  providerUsageEvents,
  researchExports,
  rankTrackingConfigs,
  competitorAnalysisConfigs,
  competitorDomains,
  competitorDiscoveryRuns,
  competitorDiscoveryResults,
  competitorDomainSnapshots,
  competitorKeywordSnapshots,
  competitorAnalysisRuns,
  competitorKeywordGaps,
  competitorOpportunities,
  competitorExports,
  trackedKeywords,
  rankSnapshots,
  rankSerpItems,
  trackedCompetitors,
  rankAlertRules,
  rankAlertEvents,
  rankTrackingSchedules,
  rankExports,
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

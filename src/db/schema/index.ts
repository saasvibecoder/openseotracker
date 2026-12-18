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

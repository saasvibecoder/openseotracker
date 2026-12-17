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

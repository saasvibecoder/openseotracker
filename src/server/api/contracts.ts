import { z } from 'zod';

/**
 * Typed API contracts (see Doc/API-CONVENTIONS.md).
 *
 * Request shapes are validated with Zod at the router boundary; response
 * shapes are the standard envelope from `responses.ts`.
 */

export const registerRequest = z.object({
  name: z.string().min(1).max(120),
  email: z.string().email().max(254),
  password: z
    .string()
    .min(12, 'Password must be at least 12 characters')
    .max(128)
    .regex(/[a-z]/, 'Must contain a lowercase letter')
    .regex(/[A-Z]/, 'Must contain an uppercase letter')
    .regex(/[0-9]/, 'Must contain a digit'),
});

export const loginRequest = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(128),
});

export const createExampleJobRequest = z.object({
  orgId: z.string().min(1),
  projectId: z.string().min(1).nullish(),
  message: z.string().min(1).max(500),
  idempotencyKey: z.string().min(8).max(200).nullish(),
});

export const recordAuditEventRequest = z.object({
  orgId: z.string().min(1),
  action: z.string().min(1).max(120),
  resourceType: z.string().min(1).max(120),
  resourceId: z.string().max(200).nullish(),
  metadata: z.record(z.string(), z.unknown()).nullish(),
});

export type RegisterRequest = z.infer<typeof registerRequest>;
export type LoginRequest = z.infer<typeof loginRequest>;
export type CreateExampleJobRequest = z.infer<typeof createExampleJobRequest>;
export type RecordAuditEventRequest = z.infer<typeof recordAuditEventRequest>;

export interface MeResponse {
  user: { id: string; email: string; name: string };
  memberships: { orgId: string; orgName: string; role: string }[];
}

export interface CreateJobResponse {
  jobId: string;
  status: string;
  deduplicated: boolean;
}

export interface AuditEventResponse {
  id: string;
  orgId: string;
  action: string;
  resourceType: string;
  createdAt: number;
}

export const createOrganizationRequest = z.object({
  name: z.string().min(1).max(120),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase letters, digits and dashes')
    .min(1)
    .max(80)
    .optional(),
});

export const updateOrganizationRequest = z.object({
  name: z.string().min(1).max(120),
});

export const transferOwnershipRequest = z.object({
  userId: z.string().min(1).max(100),
});

export const createProjectRequest = z.object({
  name: z.string().min(1).max(160),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must be lowercase letters, digits and dashes')
    .min(1)
    .max(120)
    .optional(),
  description: z.string().max(1000).nullish(),
});

export const updateProjectRequest = z.object({
  name: z.string().min(1).max(160).optional(),
  description: z.string().max(1000).nullish(),
});

export type CreateOrganizationRequest = z.infer<typeof createOrganizationRequest>;
export type UpdateOrganizationRequest = z.infer<typeof updateOrganizationRequest>;
export type TransferOwnershipRequest = z.infer<typeof transferOwnershipRequest>;
export type CreateProjectRequest = z.infer<typeof createProjectRequest>;
export type UpdateProjectRequest = z.infer<typeof updateProjectRequest>;

export interface OrganizationResponse {
  id: string;
  name: string;
  slug: string;
  role: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectResponse {
  id: string;
  orgId: string;
  name: string;
  slug: string;
  description: string | null;
  createdAt: number;
  updatedAt: number;
}

export const runKeywordSuggestionsRequest = z.object({
  orgId: z.string().min(1),
  projectId: z.string().min(1).nullish(),
  keyword: z.string().min(2).max(200),
  locationCode: z.number().int(),
  languageCode: z.string().min(2).max(12),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).default(0),
  includeSeedKeyword: z.boolean().default(true),
  includeSerpInfo: z.boolean().default(false),
});

export const runKeywordMetricsRequest = z.object({
  orgId: z.string().min(1),
  projectId: z.string().min(1).nullish(),
  keywords: z.array(z.string().min(1).max(200)).min(1).max(700),
  locationCode: z.number().int(),
  languageCode: z.string().min(2).max(12),
  includeSerpInfo: z.boolean().default(false),
  includeMonthlySearches: z.boolean().default(true),
});

export const runSerpResearchRequest = z.object({
  orgId: z.string().min(1),
  projectId: z.string().min(1).nullish(),
  keyword: z.string().min(2).max(200),
  locationCode: z.number().int(),
  languageCode: z.string().min(2).max(12),
  device: z.enum(['desktop', 'mobile']).default('desktop'),
  depth: z.number().int().min(10).max(700).default(100),
});

export const createResearchExportRequest = z.object({
  orgId: z.string().min(1),
  researchId: z.string().min(1),
});

export const providerTestRequest = z.object({
  orgId: z.string().min(1),
});

export type RunKeywordSuggestionsRequest = z.infer<typeof runKeywordSuggestionsRequest>;
export type RunKeywordMetricsRequest = z.infer<typeof runKeywordMetricsRequest>;
export type RunSerpResearchRequest = z.infer<typeof runSerpResearchRequest>;
export type CreateResearchExportRequest = z.infer<typeof createResearchExportRequest>;
export type ProviderTestRequest = z.infer<typeof providerTestRequest>;

// ---------------------------------------------------------------------------
// Rank tracking (Phase 3)
// ---------------------------------------------------------------------------

export const createRankConfigRequest = z.object({
  orgId: z.string().min(1),
  projectId: z.string().min(1),
  name: z.string().min(1).max(120),
  targetDomain: z.string().min(3).max(253),
  locationCode: z.number().int(),
  languageCode: z.string().min(2).max(12),
  deviceType: z.enum(['desktop', 'mobile']).default('desktop'),
  frequency: z.enum(['daily', 'weekly']).default('daily'),
  observationDepth: z.number().int().min(10).max(700).default(100),
});

export const updateRankConfigRequest = z
  .object({
    name: z.string().min(1).max(120).optional(),
    targetDomain: z.string().min(3).max(253).optional(),
    locationCode: z.number().int().optional(),
    languageCode: z.string().min(2).max(12).optional(),
    deviceType: z.enum(['desktop', 'mobile']).optional(),
    frequency: z.enum(['daily', 'weekly']).optional(),
    observationDepth: z.number().int().min(10).max(700).optional(),
    status: z.enum(['active', 'paused']).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'At least one field is required' });

export const addRankKeywordsRequest = z.object({
  orgId: z.string().min(1),
  keywords: z.array(z.string().min(1).max(200)).min(1).max(1000),
  tags: z.array(z.string().min(1).max(50)).max(20).default([]),
  sourceResearchId: z.string().min(1).nullish(),
});

export const importRankKeywordsRequest = z.object({
  orgId: z.string().min(1),
  researchId: z.string().min(1),
  limit: z.number().int().min(1).max(1000).default(100),
});

export const rankKeywordStatusRequest = z.object({
  orgId: z.string().min(1),
  status: z.enum(['active', 'paused']),
});

export const runRankCheckRequest = z.object({
  orgId: z.string().min(1),
  keywordId: z.string().min(1),
});

export const addRankCompetitorRequest = z.object({
  orgId: z.string().min(1),
  domain: z.string().min(3).max(253),
  displayName: z.string().min(1).max(120).nullish(),
});

export const createRankAlertRuleRequest = z.object({
  orgId: z.string().min(1),
  trackingConfigId: z.string().min(1),
  trackedKeywordId: z.string().min(1).nullish(),
  alertType: z.enum([
    'position_gained',
    'position_lost',
    'entered_top_3',
    'entered_top_10',
    'dropped_out_top_10',
    'domain_not_found',
    'competitor_overtook',
  ]),
  threshold: z.number().int().min(1).max(100).nullish(),
});

export const updateRankAlertRuleRequest = z
  .object({
    orgId: z.string().min(1),
    enabled: z.boolean().optional(),
    threshold: z.number().int().min(1).max(100).nullish(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'At least one field is required' });

export const rankAlertActionRequest = z.object({
  orgId: z.string().min(1),
});

export const createRankExportRequest = z.object({
  orgId: z.string().min(1),
  trackingConfigId: z.string().min(1),
});

export type CreateRankConfigRequest = z.infer<typeof createRankConfigRequest>;
export type UpdateRankConfigRequest = z.infer<typeof updateRankConfigRequest>;
export type AddRankKeywordsRequest = z.infer<typeof addRankKeywordsRequest>;
export type ImportRankKeywordsRequest = z.infer<typeof importRankKeywordsRequest>;
export type RunRankCheckRequest = z.infer<typeof runRankCheckRequest>;
export type AddRankCompetitorRequest = z.infer<typeof addRankCompetitorRequest>;
export type CreateRankAlertRuleRequest = z.infer<typeof createRankAlertRuleRequest>;
export type UpdateRankAlertRuleRequest = z.infer<typeof updateRankAlertRuleRequest>;
export type CreateRankExportRequest = z.infer<typeof createRankExportRequest>;

// --- Competitor analysis (Phase 4) ------------------------------------------

export const competitorSettingsSchema = z
  .object({
    discoveryLimit: z.number().int().min(1).max(100).optional(),
    keywordCollectionLimit: z.number().int().min(1).max(1000).optional(),
    minSearchVolume: z.number().int().min(0).max(10_000_000).optional(),
    minRankingPosition: z.number().int().min(1).max(100).optional(),
    matchMode: z.enum(['root', 'subdomain']).optional(),
    cacheTtlSeconds: z.number().int().min(0).max(604_800).optional(),
  })
  .strict();

export const createCompetitorConfigRequest = z.object({
  orgId: z.string().min(1),
  projectId: z.string().min(1),
  name: z.string().min(1).max(120),
  targetDomain: z.string().min(3).max(253),
  locationCode: z.number().int().min(1).max(100000),
  languageCode: z.string().min(2).max(10),
  settings: competitorSettingsSchema.optional(),
});

export const updateCompetitorConfigRequest = z
  .object({
    orgId: z.string().min(1),
    name: z.string().min(1).max(120).optional(),
    targetDomain: z.string().min(3).max(253).optional(),
    locationCode: z.number().int().min(1).max(100000).optional(),
    languageCode: z.string().min(2).max(10).optional(),
    settings: competitorSettingsSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'At least one field is required' });

export const competitorConfigStatusRequest = z.object({
  orgId: z.string().min(1),
  status: z.enum(['active', 'paused']),
});

export const discoverCompetitorsRequest = z.object({
  orgId: z.string().min(1),
});

export const addCompetitorRequest = z.object({
  orgId: z.string().min(1),
  domain: z.string().min(3).max(253),
  displayName: z.string().min(1).max(120).nullish(),
  competitorType: z
    .enum(['direct', 'organic', 'marketplace', 'directory', 'publisher', 'other'])
    .optional(),
});

export const reviewDiscoveryResultRequest = z.object({
  orgId: z.string().min(1),
  relevance: z.enum(['relevant', 'irrelevant', 'ignored']),
});

export const updateCompetitorRequest = z
  .object({
    orgId: z.string().min(1),
    displayName: z.string().max(120).nullish(),
    competitorType: z
      .enum(['direct', 'organic', 'marketplace', 'directory', 'publisher', 'other'])
      .optional(),
    relevanceStatus: z.enum(['pending', 'relevant', 'irrelevant', 'ignored']).optional(),
    monitoringStatus: z.enum(['monitored', 'paused', 'not_monitored']).optional(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'At least one field is required' });

export const competitorDomainComparisonRequest = z.object({
  orgId: z.string().min(1),
  competitorIds: z.array(z.string().min(1)).max(50).optional(),
  forceRefresh: z.boolean().default(false),
});

export const competitorKeywordCollectionRequest = z.object({
  orgId: z.string().min(1),
  domain: z.string().min(3).max(253).optional(),
});

export const competitorKeywordGapRequest = z.object({
  orgId: z.string().min(1),
  competitorIds: z.array(z.string().min(1)).max(50).optional(),
  collectMissing: z.boolean().default(true),
});

export const competitorHistoricalRequest = z.object({
  orgId: z.string().min(1),
  competitorIds: z.array(z.string().min(1)).max(50).optional(),
});

export const createCompetitorExportRequest = z.object({
  orgId: z.string().min(1),
  exportType: z.enum([
    'discovered_competitors',
    'domain_comparison',
    'keyword_gaps',
    'shared_keywords',
    'competitor_keywords',
    'opportunities',
    'historical_metrics',
  ]),
  analysisRunId: z.string().min(1).nullish(),
});

export const updateCompetitorOpportunityRequest = z
  .object({
    orgId: z.string().min(1),
    status: z.enum(['new', 'reviewed', 'saved', 'dismissed']).optional(),
    priority: z.number().int().min(0).max(100).nullish(),
    notes: z.string().max(2000).nullish(),
  })
  .refine((v) => Object.keys(v).length > 1, { message: 'At least one field is required' });

export type CreateCompetitorConfigRequest = z.infer<typeof createCompetitorConfigRequest>;
export type UpdateCompetitorConfigRequest = z.infer<typeof updateCompetitorConfigRequest>;
export type AddCompetitorRequest = z.infer<typeof addCompetitorRequest>;
export type CreateCompetitorExportRequest = z.infer<typeof createCompetitorExportRequest>;
export type UpdateCompetitorOpportunityRequest = z.infer<typeof updateCompetitorOpportunityRequest>;

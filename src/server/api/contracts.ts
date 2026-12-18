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

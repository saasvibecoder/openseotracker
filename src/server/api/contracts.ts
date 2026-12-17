import { z } from 'zod';

/**
 * Typed API contracts (see docs/API-CONVENTIONS.md).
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

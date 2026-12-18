import type { z } from 'zod';
import { jsonError, jsonOk } from './responses';
import type { Services } from '@/server/composition';
import {
  SESSION_COOKIE,
  sessionCookieAttributes,
  SESSION_COOKIE_MAX_AGE_SECONDS,
} from '@/lib/auth/cookies';
import {
  ConflictError,
  DomainError,
  ForbiddenError,
  NotFoundError,
  ProviderNotConfiguredError,
  QuotaExceededError,
  UnauthorizedError,
  ValidationError,
} from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';
import { hasRole } from '@/server/domain/principal';
import {
  registerRequest,
  loginRequest,
  createExampleJobRequest,
  recordAuditEventRequest,
  createOrganizationRequest,
  updateOrganizationRequest,
  transferOwnershipRequest,
  createProjectRequest,
  updateProjectRequest,
} from './contracts';
import type {
  CreateJobResponse,
  AuditEventResponse,
  OrganizationResponse,
  ProjectResponse,
} from './contracts';
import type { RuntimeEnv } from '@/lib/env';

/**
 * Framework-agnostic API handlers: (request, ctx) -> Response.
 *
 * Astro API routes (see `src/pages/api/[...route].ts`) delegate here, so
 * validation, error mapping, and response shaping exist in exactly one layer.
 */

export interface ApiContext {
  env: RuntimeEnv;
  services: Services;
  principal: Principal | null;
  ip: string | null;
}

export function parseJsonBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ValidationError(
      'Invalid request body',
      result.error.issues.map((i) => ({ path: i.path, message: i.message })),
    );
  }
  return result.data;
}

export function requirePrincipal(ctx: ApiContext): Principal {
  if (!ctx.principal) throw new UnauthorizedError();
  return ctx.principal;
}

/**
 * Fixed-window rate limiting for abuse-sensitive endpoints. Keyed by client IP
 * when available. Fails open when the limiter is unavailable (see SECURITY.md);
 * exceeding the budget returns 429 with Retry-After.
 *
 * In development only, requests carrying `x-e2e-bypass: 1` skip the limiter so
 * e2e suites (many registrations from one local IP) are not throttled. The
 * header is ignored when APP_ENV is 'production'.
 */
async function enforceRateLimit(
  request: Request,
  ctx: ApiContext,
  bucket: string,
  maxRequests: number,
  windowSeconds: number,
): Promise<void> {
  const bypass = ctx.env.APP_ENV !== 'production' && request.headers.get('x-e2e-bypass') === '1';
  if (bypass) return;

  const key = `${bucket}:${ctx.ip ?? 'unknown'}`;
  const { allowed } = await ctx.services.rateLimiter.limit(key, maxRequests, windowSeconds);
  if (!allowed) {
    const response = jsonError('rate_limited', 'Too many requests, try again later');
    response.headers.set('Retry-After', String(windowSeconds));
    throw new HandledResponse(response);
  }
}

/** Carries an already-built response through the error path. */
export class HandledResponse extends Error {
  constructor(public readonly response: Response) {
    super('handled response');
    this.name = 'HandledResponse';
  }
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ValidationError('Request body must be valid JSON');
  }
}

function cookieAttributes(env: RuntimeEnv, maxAgeSeconds: number): string {
  const attributes = sessionCookieAttributes(maxAgeSeconds, env.APP_ENV === 'production');
  return Object.entries(attributes)
    .map(([k, v]) => (v === true ? k : `${k}=${v}`))
    .join('; ');
}

function setSessionCookie(response: Response, token: string, env: RuntimeEnv): Response {
  response.headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE}=${token}; ${cookieAttributes(env, SESSION_COOKIE_MAX_AGE_SECONDS)}`,
  );
  return response;
}

function clearSessionCookie(response: Response, env: RuntimeEnv): Response {
  response.headers.append(
    'Set-Cookie',
    `${SESSION_COOKIE}=; ${cookieAttributes(env, 0)}; Expires=Thu, 01 Jan 1970 00:00:00 GMT`,
  );
  return response;
}

export async function handleRegister(request: Request, ctx: ApiContext): Promise<Response> {
  await enforceRateLimit(request, ctx, 'register', 5, 15 * 60);
  const input = parseJsonBody(registerRequest, await readJson(request));
  const { userId, orgId, token } = await ctx.services.auth.register({ ...input, ip: ctx.ip });
  const response = jsonOk({ userId, orgId }, { status: 201 });
  return setSessionCookie(response, token, ctx.env);
}

export async function handleLogin(request: Request, ctx: ApiContext): Promise<Response> {
  await enforceRateLimit(request, ctx, 'login', 10, 15 * 60);
  const input = parseJsonBody(loginRequest, await readJson(request));
  const userAgent = request.headers.get('user-agent');
  const { userId, token } = await ctx.services.auth.login({ ...input, ip: ctx.ip, userAgent });
  const response = jsonOk({ userId });
  return setSessionCookie(response, token, ctx.env);
}

export async function handleLogout(_request: Request, ctx: ApiContext): Promise<Response> {
  if (ctx.principal) {
    await ctx.services.auth.logout(ctx.principal.sessionId, ctx.principal);
  }
  return clearSessionCookie(jsonOk({ ok: true }), ctx.env);
}

export async function handleMe(_request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  return jsonOk({
    user: { id: principal.userId, email: principal.email, name: principal.name },
    membership: principal.membership,
  });
}

export async function handleRecordAuditEvent(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(recordAuditEventRequest, await readJson(request));

  if (!hasRole(principal, input.orgId, 'member')) throw new ForbiddenError();

  const event = await ctx.services.audit.record({
    orgId: input.orgId,
    actorUserId: principal.userId,
    action: input.action,
    resourceType: input.resourceType,
    resourceId: input.resourceId ?? null,
    metadata: input.metadata ?? null,
    ip: ctx.ip,
  });

  const body: AuditEventResponse = {
    id: event.id,
    orgId: event.orgId,
    action: event.action,
    resourceType: event.resourceType,
    createdAt: event.createdAt,
  };
  return jsonOk(body, { status: 201 });
}

export async function handleListAuditEvents(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  if (!orgId) throw new ValidationError('orgId is required');
  if (!hasRole(principal, orgId, 'viewer')) throw new ForbiddenError();

  const events = await ctx.services.auditEvents.listByOrg(orgId, 50);
  return jsonOk(
    events.map((e) => ({
      id: e.id,
      orgId: e.orgId,
      action: e.action,
      resourceType: e.resourceType,
      resourceId: e.resourceId,
      createdAt: e.createdAt,
    })),
  );
}

/**
 * Example of the shared-service proof: this HTTP route and the queue consumer
 * (via the example executor) both reach the same `AuditService`.
 */
export async function handleCreateExampleJob(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createExampleJobRequest, await readJson(request));

  if (!hasRole(principal, input.orgId, 'member')) throw new ForbiddenError();

  const { job, deduplicated } = await ctx.services.jobs.createJob({
    orgId: input.orgId,
    projectId: input.projectId ?? null,
    type: 'example.audit_write',
    payload: { message: input.message },
    idempotencyKey: input.idempotencyKey ?? null,
  });

  const dispatched = deduplicated ? job : await ctx.services.jobs.dispatch(job);

  const body: CreateJobResponse = { jobId: dispatched.id, status: dispatched.status, deduplicated };
  return jsonOk(body, { status: deduplicated ? 200 : 202 });
}

export function mapDomainError(error: unknown): Response {
  if (error instanceof HandledResponse) return error.response;
  if (error instanceof ValidationError)
    return jsonError('validation_error', error.message, error.details);
  if (error instanceof UnauthorizedError) return jsonError('unauthorized', error.message);
  if (error instanceof ForbiddenError) return jsonError('forbidden', error.message);
  if (error instanceof NotFoundError) return jsonError('not_found', error.message);
  if (error instanceof ConflictError) return jsonError('conflict', error.message);
  if (error instanceof QuotaExceededError)
    return jsonError('quota_exceeded', error.message, { metric: error.metric, limit: error.limit });
  if (error instanceof ProviderNotConfiguredError)
    return jsonError('provider_not_configured', error.message);
  if (error instanceof DomainError) return jsonError('bad_request', error.message);
  throw error;
}

export async function handleCreateOrganization(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createOrganizationRequest, await readJson(request));
  const org = await ctx.services.organizations.create(principal, input);
  const body: OrganizationResponse = { ...org, role: org.role };
  return jsonOk(body, { status: 201 });
}

export async function handleListOrganizations(
  _request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgs = await ctx.services.organizations.listForUser(principal.userId);
  return jsonOk(orgs);
}

export async function handleGetOrganization(
  _request: Request,
  ctx: ApiContext,
  orgId: string,
): Promise<Response> {
  const org = await ctx.services.organizations.get(requirePrincipal(ctx), orgId);
  return jsonOk(org);
}

export async function handleUpdateOrganization(
  request: Request,
  ctx: ApiContext,
  orgId: string,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(updateOrganizationRequest, await readJson(request));
  const org = await ctx.services.organizations.update(principal, orgId, input);
  return jsonOk(org);
}

export async function handleDeleteOrganization(
  _request: Request,
  ctx: ApiContext,
  orgId: string,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  await ctx.services.organizations.delete(principal, orgId);
  return jsonOk({ ok: true });
}

export async function handleTransferOwnership(
  request: Request,
  ctx: ApiContext,
  orgId: string,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(transferOwnershipRequest, await readJson(request));
  await ctx.services.organizations.transferOwnership(principal, orgId, input.userId);
  return jsonOk({ ok: true });
}

export async function handleCreateProject(
  request: Request,
  ctx: ApiContext,
  orgId: string,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createProjectRequest, await readJson(request));
  const project = await ctx.services.projects.create(principal, orgId, input);
  const body: ProjectResponse = {
    id: project.id,
    orgId: project.orgId,
    name: project.name,
    slug: project.slug,
    description: project.description,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
  return jsonOk(body, { status: 201 });
}

export async function handleListProjects(
  _request: Request,
  ctx: ApiContext,
  orgId: string,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const projects = await ctx.services.projects.list(principal, orgId);
  return jsonOk(
    projects.map((p) => ({
      id: p.id,
      orgId: p.orgId,
      name: p.name,
      slug: p.slug,
      description: p.description,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    })),
  );
}

export async function handleGetProject(
  _request: Request,
  ctx: ApiContext,
  orgId: string,
  projectId: string,
): Promise<Response> {
  const project = await ctx.services.projects.get(requirePrincipal(ctx), orgId, projectId);
  return jsonOk(project);
}

export async function handleUpdateProject(
  request: Request,
  ctx: ApiContext,
  orgId: string,
  projectId: string,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(updateProjectRequest, await readJson(request));
  const project = await ctx.services.projects.update(principal, orgId, projectId, input);
  return jsonOk(project);
}

export async function handleDeleteProject(
  _request: Request,
  ctx: ApiContext,
  orgId: string,
  projectId: string,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  await ctx.services.projects.delete(principal, orgId, projectId);
  return jsonOk({ ok: true });
}

import type { z } from 'zod';
import { jsonError, jsonOk } from './responses';
import type { Services } from '@/server/composition';
import {
  SESSION_COOKIE,
  sessionCookieAttributes,
  SESSION_COOKIE_MAX_AGE_SECONDS,
} from '@/lib/auth/cookies';
import {
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
  ConflictError,
  DomainError,
} from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';
import { hasRole } from '@/server/domain/principal';
import {
  registerRequest,
  loginRequest,
  createExampleJobRequest,
  recordAuditEventRequest,
} from './contracts';
import type { CreateJobResponse, AuditEventResponse } from './contracts';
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

function parseJsonBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new ValidationError(
      'Invalid request body',
      result.error.issues.map((i) => ({ path: i.path, message: i.message })),
    );
  }
  return result.data;
}

function requirePrincipal(ctx: ApiContext): Principal {
  if (!ctx.principal) throw new UnauthorizedError();
  return ctx.principal;
}

async function readJson(request: Request): Promise<unknown> {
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
  const input = parseJsonBody(registerRequest, await readJson(request));
  const { userId, orgId, token } = await ctx.services.auth.register({ ...input, ip: ctx.ip });
  const response = jsonOk({ data: { userId, orgId } }, { status: 201 });
  return setSessionCookie(response, token, ctx.env);
}

export async function handleLogin(request: Request, ctx: ApiContext): Promise<Response> {
  const input = parseJsonBody(loginRequest, await readJson(request));
  const userAgent = request.headers.get('user-agent');
  const { userId, token } = await ctx.services.auth.login({ ...input, ip: ctx.ip, userAgent });
  const response = jsonOk({ data: { userId } });
  return setSessionCookie(response, token, ctx.env);
}

export async function handleLogout(_request: Request, ctx: ApiContext): Promise<Response> {
  if (ctx.principal) {
    await ctx.services.auth.logout(ctx.principal.sessionId, ctx.principal);
  }
  return clearSessionCookie(jsonOk({ data: { ok: true } }), ctx.env);
}

export async function handleMe(_request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  return jsonOk({
    data: {
      user: { id: principal.userId, email: principal.email, name: principal.name },
      membership: principal.membership,
    },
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
  return jsonOk({ data: body }, { status: 201 });
}

export async function handleListAuditEvents(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  if (!orgId) throw new ValidationError('orgId is required');
  if (!hasRole(principal, orgId, 'viewer')) throw new ForbiddenError();

  const events = await ctx.services.auditEvents.listByOrg(orgId, 50);
  return jsonOk({
    data: events.map((e) => ({
      id: e.id,
      orgId: e.orgId,
      action: e.action,
      resourceType: e.resourceType,
      resourceId: e.resourceId,
      createdAt: e.createdAt,
    })),
  });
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
  return jsonOk({ data: body }, { status: deduplicated ? 200 : 202 });
}

export function mapDomainError(error: unknown): Response {
  if (error instanceof ValidationError)
    return jsonError('validation_error', error.message, error.details);
  if (error instanceof UnauthorizedError) return jsonError('unauthorized', error.message);
  if (error instanceof ForbiddenError) return jsonError('forbidden', error.message);
  if (error instanceof NotFoundError) return jsonError('not_found', error.message);
  if (error instanceof ConflictError) return jsonError('conflict', error.message);
  if (error instanceof DomainError) return jsonError('bad_request', error.message);
  throw error;
}

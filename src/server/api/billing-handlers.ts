/**
 * Billing + usage API handlers (Phase 8).
 *
 * Webhook security: the Stripe route verifies the HMAC signature on the RAW
 * request body before any parsing, rejects unsigned or replayed deliveries
 * and is registered with `auth: 'none'` (the signature is the credential).
 * Every other billing endpoint requires a session principal, org membership
 * and admin role for mutations. Job/usage metrics are admin-only.
 */

import { createCheckoutRequest } from './contracts';
import { parseJsonBody, readJson, requirePrincipal, type ApiContext } from './handlers';
import { jsonOk } from './responses';
import { ForbiddenError, ValidationError } from '@/server/domain/errors';
import { hasRole } from '@/server/domain/principal';
import { UNLIMITED } from '@/server/billing/plans';
import { z } from 'zod';

const BILLING_METRICS = [
  'projects',
  'tracked_keywords',
  'rank_checks',
  'keyword_research_requests',
  'site_audits',
  'backlink_analyses',
  'ai_visibility_runs',
  'exports',
] as const;

export async function handleListPlans(_request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(_request.url).searchParams.get('orgId');
  if (!orgId) throw new ValidationError('orgId query parameter is required');
  const plans = await ctx.services.billing.listPlans(principal, orgId);
  return jsonOk({ plans });
}

export async function handleGetSubscription(_request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(_request.url).searchParams.get('orgId');
  if (!orgId) throw new ValidationError('orgId query parameter is required');
  const subscription = await ctx.services.billing.getSubscription(principal, orgId);
  return jsonOk({ subscription });
}

export async function handleCreateCheckout(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(createCheckoutRequest, await readJson(request));
  const session = await ctx.services.billing.createCheckoutSession(principal, input.orgId, {
    planSlug: input.planSlug,
    interval: input.interval,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
  });
  return jsonOk(session, { status: 201 });
}

export async function handleCreatePortalSession(
  request: Request,
  ctx: ApiContext,
): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const input = parseJsonBody(
    z.object({ orgId: z.string().min(1), returnUrl: z.string().url().max(500) }),
    await readJson(request),
  );
  const session = await ctx.services.billing.createPortalSession(
    principal,
    input.orgId,
    input.returnUrl,
  );
  return jsonOk(session);
}

export async function handleListInvoices(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  if (!orgId) throw new ValidationError('orgId query parameter is required');
  const invoices = await ctx.services.billing.listInvoices(principal, orgId);
  return jsonOk({ invoices });
}

/**
 * Payment webhook. The signature over the raw body is the authentication:
 * no session, no trust in payload content beyond signature verification.
 */
export async function handlePaymentWebhook(request: Request, ctx: ApiContext): Promise<Response> {
  const providerName = pathId(request, 3);
  const rawBody = await request.text();
  const verifier = ctx.services.billingWebhookVerifier;
  if (!verifier || verifier.name !== providerName) {
    return jsonOk({ received: false, reason: 'provider_not_configured' });
  }
  try {
    await verifier.verifyWebhookSignature(rawBody, request.headers.get('stripe-signature'));
  } catch (error) {
    if (error instanceof ValidationError) {
      return jsonOk({ received: false, reason: 'invalid_signature' }, { status: 400 });
    }
    return jsonOk({ received: false, reason: 'webhook_secret_not_configured' }, { status: 400 });
  }
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>;
  } catch {
    return jsonOk({ received: false, reason: 'invalid_json' }, { status: 400 });
  }
  const eventId = typeof payload.id === 'string' ? payload.id : '';
  const eventType = typeof payload.type === 'string' ? payload.type : '';
  if (!eventId || !eventType) {
    return jsonOk({ received: false, reason: 'missing_event_fields' }, { status: 400 });
  }
  const outcome = await ctx.services.billing.handleWebhookEvent(providerName, {
    id: eventId,
    type: eventType,
    payload,
  });
  return jsonOk({ received: true, outcome });
}

export async function handleUsageOverview(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  if (!orgId) throw new ValidationError('orgId query parameter is required');
  if (!principal.membership || principal.membership.orgId !== orgId) {
    throw new ForbiddenError();
  }
  const overview = await ctx.services.usage.overview(orgId, [...BILLING_METRICS]);
  const subscription = await ctx.services.billing.getSubscription(principal, orgId);
  return jsonOk({
    overview: {
      ...overview,
      metrics: overview.metrics.map((metric) => ({
        ...metric,
        unlimited: metric.limit === UNLIMITED,
      })),
    },
    subscription,
  });
}

/** Admin job-queue metrics: counts by status and type, with avg execution time. */
export async function handleJobMetrics(request: Request, ctx: ApiContext): Promise<Response> {
  const principal = requirePrincipal(ctx);
  const orgId = new URL(request.url).searchParams.get('orgId');
  if (!orgId) throw new ValidationError('orgId query parameter is required');
  if (!hasRole(principal, orgId, 'admin')) {
    throw new ForbiddenError('Administrator role required');
  }
  return jsonOk(await ctx.services.jobs.stats(orgId));
}

function pathId(request: Request, position: number): string | null {
  const segments = new URL(request.url).pathname.split('/').filter(Boolean);
  return segments[position] ?? null;
}

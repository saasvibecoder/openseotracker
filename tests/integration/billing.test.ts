/**
 * Phase 8 integration tests: billing lifecycle, webhook security and quota
 * enforcement. Stripe is exercised through signed webhook fixtures and a
 * deterministic provider stub — no network, no credentials.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { createDb, type Database } from '@/db/client';
import { seedTenant } from '../helpers/seed';
import type { Principal } from '@/server/domain/principal';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { AuditService } from '@/server/application/audit-service';
import {
  BillingCustomerRepository,
  BillingEventRepository,
  BillingPlanRepository,
  InvoiceRepository,
  SubscriptionRepository,
  UsageCounterRepository,
  UsageReservationRepository,
} from '@/server/infrastructure/db/billing-repository';
import { BillingService } from '@/server/application/billing-service';
import { UsageService } from '@/server/application/usage-service';
import { StripeBillingProvider } from '@/server/billing/stripe';
import {
  QuotaExceededError,
  ProviderNotConfiguredError,
  ValidationError,
} from '@/server/domain/errors';

function makePrincipal(
  userId: string,
  orgId: string | null,
  role: 'owner' | 'admin' | 'member' | 'viewer',
): Principal {
  return {
    userId,
    email: `${userId}@test.local`,
    name: 'T',
    sessionId: 'session-test',
    membership: orgId ? { orgId, role } : null,
  };
}

interface Ctx {
  drizzle: Database;
  db: DatabaseSync;
  billing: BillingService;
  billingNoProvider: BillingService;
  usage: UsageService;
  provider: StripeBillingProvider;
  principal: ReturnType<typeof makePrincipal>;
  viewer: ReturnType<typeof makePrincipal>;
  other: ReturnType<typeof makePrincipal>;
}

const WEBHOOK_SECRET = 'whsec_test_secret_0123456789abcdef';

async function buildCtx(): Promise<Ctx> {
  const db = new DatabaseSync(':memory:');
  await applyMigrations(db);
  await seedTenant(db, { orgId: 'org-a', userId: 'user-a' });
  await seedTenant(db, { orgId: 'org-b', userId: 'user-b' });
  const drizzle = createDb(createD1Adapter(db));
  const audit = new AuditService(new AuditEventRepository(drizzle));
  const plans = new BillingPlanRepository(drizzle);
  const subscriptions = new SubscriptionRepository(drizzle);
  const customers = new BillingCustomerRepository(drizzle);
  const invoices = new InvoiceRepository(drizzle);
  const events = new BillingEventRepository(drizzle);
  const counters = new UsageCounterRepository(drizzle);
  const reservations = new UsageReservationRepository(drizzle);
  const provider = new StripeBillingProvider('sk_test_placeholder', WEBHOOK_SECRET);
  const billing = new BillingService(
    plans,
    subscriptions,
    customers,
    invoices,
    events,
    audit,
    provider,
    { starter: { monthly: 'price_starter_monthly' } },
  );
  const billingNoProvider = new BillingService(
    plans,
    subscriptions,
    customers,
    invoices,
    events,
    audit,
    null,
  );
  const usage = new UsageService(plans, subscriptions, counters, reservations);
  return {
    drizzle,
    db,
    billing,
    billingNoProvider,
    usage,
    provider,
    principal: makePrincipal('user-a', 'org-a', 'owner'),
    viewer: makePrincipal('user-a', 'org-a', 'viewer'),
    other: makePrincipal('user-b', 'org-b', 'owner'),
  };
}

function stripeEvent(id: string, type: string, object: Record<string, unknown>) {
  return { id, type, payload: { id, type, data: { object } } };
}

async function signedBody(provider: StripeBillingProvider, raw: string): Promise<string> {
  const timestamp = Math.floor(Date.now() / 1000);
  const key = new TextEncoder().encode(WEBHOOK_SECRET);
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    key,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(`${timestamp}.${raw}`),
  );
  const signature = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `t=${timestamp},v1=${signature}`;
}

describe('billing', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await buildCtx();
  });

  it('seeds the plan catalog and creates a default free subscription', async () => {
    const view = await ctx.billing.getSubscription(ctx.principal, 'org-a');
    expect(view.planSlug).toBe('free');
    expect(view.status).toBe('active');
    const plans = await ctx.billing.listPlans(ctx.principal, 'org-a');
    expect(plans.map((p) => p.slug)).toEqual(['free', 'starter', 'professional', 'agency']);
  });

  it('denies viewers checkout and cross-org subscription reads', async () => {
    await expect(ctx.billing.getSubscription(ctx.viewer, 'org-a')).resolves.toBeTruthy();
    await expect(
      ctx.billing.createCheckoutSession(ctx.viewer, 'org-a', {
        planSlug: 'starter',
        interval: 'monthly',
        successUrl: 'https://app.test/ok',
        cancelUrl: 'https://app.test/cancel',
      }),
    ).rejects.toThrow();
    await expect(ctx.billing.getSubscription(ctx.other, 'org-a')).rejects.toThrow();
  });

  it('fails checkout safely when the payment provider is not configured', async () => {
    await expect(
      ctx.billingNoProvider.createCheckoutSession(ctx.principal, 'org-a', {
        planSlug: 'starter',
        interval: 'monthly',
        successUrl: 'https://app.test/ok',
        cancelUrl: 'https://app.test/cancel',
      }),
    ).rejects.toThrow(ProviderNotConfiguredError);
  });

  it('activates a subscription from a signed checkout webhook and is idempotent', async () => {
    const now = Math.floor(Date.now() / 1000);
    await ctx.billing.getSubscription(ctx.principal, 'org-a');
    ctx.db
      .prepare(
        "INSERT INTO billing_customers (id, org_id, provider, provider_customer_id, created_at, updated_at) VALUES ('bc1','org-a','stripe','cus_123',1,1)",
      )
      .run();
    const event = stripeEvent('evt_1', 'customer.subscription.created', {
      id: 'sub_1',
      status: 'active',
      items: {
        data: [{ price: { id: 'price_starter_monthly', recurring: { interval: 'monthly' } } }],
      },
      current_period_start: now - 5 * 86400,
      current_period_end: now + 25 * 86400,
      cancel_at_period_end: false,
      customer: 'cus_123',
      metadata: { plan_slug: 'starter', org_id: 'org-a' },
    });
    const first = await ctx.billing.handleWebhookEvent('stripe', event);
    expect(first).toBe('processed');
    const duplicate = await ctx.billing.handleWebhookEvent('stripe', event);
    expect(duplicate).toBe('duplicate');

    const sub = await ctx.billing.getSubscription(ctx.principal, 'org-a');
    expect(sub.planSlug).toBe('starter');
    expect(sub.status).toBe('active');
  });

  it('rejects invalid, stale and tampered webhook signatures', async () => {
    const raw = JSON.stringify(stripeEvent('evt_2', 'invoice.paid', {}));
    const goodSignature = await signedBody(ctx.provider, raw);
    await expect(ctx.provider.verifyWebhookSignature(raw, goodSignature)).resolves.toBeUndefined();
    await expect(ctx.provider.verifyWebhookSignature(raw, null)).rejects.toThrow(ValidationError);
    await expect(
      ctx.provider.verifyWebhookSignature(raw + 'tampered', goodSignature),
    ).rejects.toThrow(ValidationError);
    await expect(
      ctx.provider.verifyWebhookSignature(raw, 't=1000000000,v1=deadbeef', 300),
    ).rejects.toThrow(ValidationError);
  });

  it('marks past_due on failed payments and keeps entitlements in grace', async () => {
    const now = Math.floor(Date.now() / 1000);
    await ctx.billing.getSubscription(ctx.principal, 'org-a');
    ctx.db
      .prepare(
        "INSERT INTO billing_customers (id, org_id, provider, provider_customer_id, created_at, updated_at) VALUES ('bc2','org-a','stripe','cus_456',1,1)",
      )
      .run();
    await ctx.billing.handleWebhookEvent(
      'stripe',
      stripeEvent('evt_sub', 'customer.subscription.created', {
        id: 'sub_2',
        status: 'active',
        items: {
          data: [{ price: { id: 'price_starter_monthly', recurring: { interval: 'monthly' } } }],
        },
        current_period_start: now - 5 * 86400,
        current_period_end: now + 25 * 86400,
        cancel_at_period_end: false,
        customer: 'cus_456',
        metadata: { plan_slug: 'starter', org_id: 'org-a' },
      }),
    );
    await ctx.billing.handleWebhookEvent(
      'stripe',
      stripeEvent('evt_inv', 'invoice.payment_failed', {
        id: 'in_1',
        subscription: 'sub_2',
        amount_due: 1900,
        currency: 'usd',
        status: 'open',
      }),
    );
    const sub = await ctx.billing.getSubscription(ctx.principal, 'org-a');
    expect(sub.status).toBe('grace');
    const entitlements = await ctx.usage.resolveEntitlements('org-a');
    expect(entitlements.status).toBe('grace');
    expect(entitlements.limits.rank_checks).toBe(5_000);
  });
});

describe('usage metering and quota enforcement', () => {
  let ctx: Ctx;
  beforeEach(async () => {
    ctx = await buildCtx();
  });

  it('reserves, commits and releases quota atomically', async () => {
    const reservation = await ctx.usage.reserve('org-a', 'rank_checks', 1, {
      idempotencyKey: 'rk:1',
    });
    const repeat = await ctx.usage.reserve('org-a', 'rank_checks', 1, { idempotencyKey: 'rk:1' });
    expect(repeat.id).toBe(reservation.id);
    await ctx.usage.commit('org-a', reservation);
    const overview = await ctx.usage.overview('org-a', ['rank_checks']);
    expect(overview.metrics[0]?.consumed).toBe(1);
    expect(overview.metrics[0]?.reserved).toBe(0);

    const unused = await ctx.usage.reserve('org-a', 'rank_checks', 1);
    await ctx.usage.release('org-a', unused);
    const after = await ctx.usage.overview('org-a', ['rank_checks']);
    expect(after.metrics[0]?.reserved).toBe(0);
  });

  it('blocks at the hard limit under concurrent reservations and isolates orgs', async () => {
    // Free plan allows 100 rank checks per month.
    await ctx.usage.reserve('org-a', 'rank_checks', 100);
    await expect(ctx.usage.reserve('org-a', 'rank_checks', 1)).rejects.toThrow(QuotaExceededError);
    const [a, b] = await Promise.all([
      ctx.usage.reserve('org-a', 'rank_checks', 1).catch(() => 'denied'),
      ctx.usage.reserve('org-a', 'rank_checks', 1).catch(() => 'denied'),
    ]);
    expect(a).toBe('denied');
    expect(b).toBe('denied');
    const other = await ctx.usage.reserve('org-b', 'rank_checks', 100);
    expect(other.metric).toBe('rank_checks');
  });

  it('reports warnings at the configured thresholds', async () => {
    for (let i = 0; i < 95; i += 1) {
      const r = await ctx.usage.reserve('org-a', 'rank_checks', 1);
      await ctx.usage.commit('org-a', r);
    }
    const check = await ctx.usage.checkQuota('org-a', 'rank_checks', 1);
    expect(check.percent).toBe(95);
    expect(check.warnings).toContain(90);
    expect(check.exhausted).toBe(false);
  });

  it('enforces count-based limits for projects and tracked keywords', () => {
    const entitlements = {
      planSlug: 'free',
      status: 'active',
      limits: {
        projects: 1,
        tracked_keywords: 20,
        rank_checks: 100,
        keyword_research_requests: 10,
        site_audits: 2,
        backlink_analyses: 2,
        ai_visibility_runs: 5,
        exports: 5,
        providerCostCeilingCents: 0,
      },
    };
    expect(() => ctx.usage.enforceCountLimit('projects', 1, 1, entitlements)).toThrow(
      QuotaExceededError,
    );
    expect(() => ctx.usage.enforceCountLimit('projects', 0, 1, entitlements)).not.toThrow();
  });
});

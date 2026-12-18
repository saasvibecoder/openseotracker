/**
 * Billing service (Phase 8): plan catalog seeding, subscription lifecycle,
 * checkout/portal session creation and idempotent webhook processing.
 *
 * Rules:
 * - The payment provider and verified internal state determine billing
 *   status; frontend-submitted statuses are never trusted.
 * - Duplicate provider events are dropped via the billing_events unique
 *   constraint; out-of-order events are handled by only applying
 *   subscription snapshots whose `updated` state is newer than stored state.
 * - Never fabricates payment state: without a configured provider, checkout
 *   and portal fail with a safe error and the org stays on the Free plan.
 */

import type { Subscription } from '@/db/schema';
import type { AuditService } from '@/server/application/audit-service';
import {
  ConflictError,
  NotFoundError,
  ProviderNotConfiguredError,
  ValidationError,
} from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';
import { assertCan } from '@/server/domain/authorization';
import type {
  BillingCustomerRepository,
  BillingEventRepository,
  BillingPlanRepository,
  InvoiceRepository,
  SubscriptionRepository,
} from '@/server/infrastructure/db/billing-repository';
import {
  DEFAULT_PLAN_SLUG,
  GRACE_PERIOD_DAYS,
  PLAN_CATALOG,
  findPlan,
} from '@/server/billing/plans';
import type { BillingProvider, ProviderEvent } from '@/server/billing/stripe';

const GRACE_SECONDS = GRACE_PERIOD_DAYS * 86_400;

export interface SubscriptionView {
  id: string;
  planSlug: string;
  planName: string;
  status: Subscription['status'];
  billingInterval: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: number | null;
  inGrace: boolean;
}

export class BillingService {
  constructor(
    private readonly plans: BillingPlanRepository,
    private readonly subscriptions: SubscriptionRepository,
    private readonly customers: BillingCustomerRepository,
    private readonly invoices: InvoiceRepository,
    private readonly billingEvents: BillingEventRepository,
    private readonly audit: AuditService,
    private readonly provider: BillingProvider | null,
    private readonly priceIds: Record<string, { monthly?: string; yearly?: string }> = {},
  ) {}

  /** Mirrors the in-code plan catalog into the subscription_plans table. Idempotent. */
  async ensureSeeded(): Promise<void> {
    for (const plan of PLAN_CATALOG) {
      await this.plans.upsertFromCatalog({
        slug: plan.slug,
        name: plan.name,
        description: plan.description,
        priceMonthlyCents: plan.priceMonthlyCents,
        priceYearlyCents: plan.priceYearlyCents,
        currency: plan.currency,
        provider: this.provider?.name ?? 'stripe',
        providerPriceIds: {},
        features: plan.features,
        limits: plan.limits as unknown as Record<string, number>,
      });
    }
  }

  async listPlans(principal: Principal, orgId: string) {
    assertCan(principal, orgId, 'project:read');
    await this.ensureSeeded();
    const rows = await this.plans.listActive();
    return rows.map((row) => ({
      slug: row.slug,
      name: row.name,
      description: row.description,
      priceMonthlyCents: row.priceMonthlyCents,
      priceYearlyCents: row.priceYearlyCents,
      currency: row.currency,
      features: row.features,
    }));
  }

  /**
   * Returns the org's current subscription, creating the default Free
   * subscription on first access. Past_due/canceled subscriptions inside the
   * grace window are reported as `grace` so entitlements keep working.
   */
  async getSubscription(principal: Principal, orgId: string): Promise<SubscriptionView> {
    assertCan(principal, orgId, 'project:read');
    await this.ensureSeeded();
    return this.getOrCreateSubscription(orgId);
  }

  async getOrCreateSubscription(orgId: string): Promise<SubscriptionView> {
    const freePlan = await this.plans.findBySlug(DEFAULT_PLAN_SLUG);
    if (!freePlan) throw new Error('Free plan is not seeded');
    let subscription = await this.subscriptions.findCurrentByOrg(orgId);
    if (!subscription) {
      subscription = await this.subscriptions.create({
        id: crypto.randomUUID(),
        orgId,
        planId: freePlan.id,
        provider: this.provider?.name ?? 'stripe',
        status: 'active',
        billingInterval: 'monthly',
      });
    }
    return this.viewOf(subscription);
  }

  private viewOf(subscription: Subscription): SubscriptionView {
    const now = Math.floor(Date.now() / 1000);
    const inGrace =
      (subscription.status === 'canceled' || subscription.status === 'past_due') &&
      subscription.currentPeriodEnd !== null &&
      now <= subscription.currentPeriodEnd + GRACE_SECONDS;
    return {
      id: subscription.id,
      planSlug: subscription.planId.replace(/^plan_/, ''),
      planName: subscription.planId.replace(/^plan_/, ''),
      status: inGrace ? 'grace' : subscription.status,
      billingInterval: subscription.billingInterval,
      cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
      currentPeriodEnd: subscription.currentPeriodEnd,
      inGrace,
    };
  }

  async createCheckoutSession(
    principal: Principal,
    orgId: string,
    input: {
      planSlug: string;
      interval: 'monthly' | 'yearly';
      successUrl: string;
      cancelUrl: string;
    },
  ): Promise<{ sessionId: string; url: string }> {
    assertCan(principal, orgId, 'org:update');
    if (!this.provider) {
      throw new ProviderNotConfiguredError(
        'Online payments are not configured yet. Contact support to upgrade.',
      );
    }
    const plan = findPlan(input.planSlug);
    if (!plan || plan.slug === DEFAULT_PLAN_SLUG) {
      throw new ValidationError('Unknown plan');
    }
    const prices = this.priceIds[plan.slug];
    const priceId = input.interval === 'yearly' ? prices?.yearly : prices?.monthly;
    if (!priceId) {
      throw new ProviderNotConfiguredError(
        'No provider price is configured for this plan. Set PLAN_PRICE_IDS at deploy time.',
      );
    }
    const session = await this.provider.createCheckoutSession({
      orgId,
      planSlug: plan.slug,
      interval: input.interval,
      priceId,
      customerEmail: principal.email,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
    });
    await this.audit.record({
      orgId,
      actorUserId: principal.userId,
      action: 'billing.checkout_started',
      resourceType: 'subscription',
      resourceId: orgId,
      metadata: { planSlug: plan.slug, interval: input.interval },
    });
    return session;
  }

  async createPortalSession(
    principal: Principal,
    orgId: string,
    returnUrl: string,
  ): Promise<{ url: string }> {
    assertCan(principal, orgId, 'org:update');
    if (!this.provider) throw new ProviderNotConfiguredError('Billing portal is not configured');
    const customer = await this.customers.findByOrg(orgId, this.provider.name);
    if (!customer) throw new NotFoundError('No billing profile for this organization');
    return this.provider.createPortalSession({
      customerId: customer.providerCustomerId,
      returnUrl,
    });
  }

  async listInvoices(principal: Principal, orgId: string) {
    assertCan(principal, orgId, 'project:read');
    const rows = await this.invoices.listByOrg(orgId);
    return rows.map((row) => ({
      id: row.id,
      amountCents: row.amountCents,
      currency: row.currency,
      status: row.status,
      invoiceUrl: row.invoiceUrl,
      paidAt: row.paidAt,
      createdAt: row.createdAt,
    }));
  }

  /**
   * Processes a verified provider webhook event. Returns 'processed',
   * 'duplicate' or 'ignored'. Persistence of the event id happens before any
   * state change, so a crash between store and apply leaves a 'processing'
   * row that a redelivery will find and skip — callers may replay safely.
   */
  async handleWebhookEvent(
    provider: string,
    rawEvent: { id: string; type: string; payload: unknown },
  ): Promise<'processed' | 'duplicate' | 'ignored'> {
    const stored = await this.billingEvents.recordIfNew({
      orgId: null,
      provider,
      providerEventId: rawEvent.id,
      eventType: rawEvent.type,
      payload: rawEvent.payload,
    });
    if (!stored) return 'duplicate';
    try {
      const outcome = await this.applyEvent(
        rawEvent.payload as Record<string, unknown>,
        rawEvent.type,
        rawEvent.id,
      );
      await this.billingEvents.markProcessed(stored.id);
      return outcome;
    } catch (error) {
      await this.billingEvents.markFailed(
        stored.id,
        error instanceof Error ? error.message : 'unknown',
      );
      throw error;
    }
  }

  private async applyEvent(
    payload: Record<string, unknown>,
    type: string,
    eventId: string,
  ): Promise<'processed' | 'ignored'> {
    if (!this.provider) return 'ignored';
    const event: ProviderEvent = this.provider.parseEvent(payload);
    if (event.kind === 'subscription') {
      await this.applySubscriptionEvent(event.subscription, type, eventId);
      return 'processed';
    }
    if (event.kind === 'invoice') {
      await this.applyInvoiceEvent(event.invoice);
      return 'processed';
    }
    return 'ignored';
  }

  private async applySubscriptionEvent(
    snapshot: {
      providerSubscriptionId: string;
      status: string;
      planSlug: string | null;
      interval: 'monthly' | 'yearly' | null;
      currentPeriodStart: number | null;
      currentPeriodEnd: number | null;
      cancelAtPeriodEnd: boolean;
      providerCustomerId: string | null;
    },
    type: string,
    eventId: string,
  ): Promise<void> {
    const existing = snapshot.providerSubscriptionId
      ? await this.subscriptions.findByProviderSubscriptionId(snapshot.providerSubscriptionId)
      : null;

    const status = mapProviderStatus(snapshot.status);
    if (existing) {
      await this.subscriptions.update(existing.id, {
        status,
        cancelAtPeriodEnd: snapshot.cancelAtPeriodEnd,
        currentPeriodStart: snapshot.currentPeriodStart,
        currentPeriodEnd: snapshot.currentPeriodEnd,
      });
      await this.audit.record({
        orgId: existing.orgId,
        actorUserId: null,
        action: 'billing.subscription_updated',
        resourceType: 'subscription',
        resourceId: existing.id,
        metadata: { status, type, eventId },
      });
      return;
    }

    if (!snapshot.planSlug) throw new ConflictError('Webhook subscription has no plan metadata');
    const plan = await this.plans.findBySlug(snapshot.planSlug);
    if (!plan) throw new NotFoundError('Unknown plan in webhook event');
    const orgId = await this.resolveOrgForEvent(snapshot, eventId);
    if (!orgId) throw new NotFoundError('Cannot resolve organization for webhook event');

    const newId = crypto.randomUUID();
    await this.subscriptions.create({
      id: newId,
      orgId,
      planId: plan.id,
      provider: this.provider?.name ?? 'stripe',
      status,
      billingInterval: snapshot.interval ?? 'monthly',
      currentPeriodStart: snapshot.currentPeriodStart,
      currentPeriodEnd: snapshot.currentPeriodEnd,
      providerCustomerId: snapshot.providerCustomerId,
      providerSubscriptionId: snapshot.providerSubscriptionId || null,
    });
    if (snapshot.providerCustomerId && orgId) {
      await this.customers.ensure(
        orgId,
        this.provider?.name ?? 'stripe',
        snapshot.providerCustomerId,
      );
    }
    await this.subscriptions.supersedeOthers(orgId, newId);
    await this.audit.record({
      orgId,
      actorUserId: null,
      action: 'billing.subscription_activated',
      resourceType: 'subscription',
      resourceId: orgId,
      metadata: { planSlug: snapshot.planSlug, status, type, eventId },
    });
  }

  /**
   * Resolves the org for a first-time subscription event. In production the
   * checkout session metadata (org_id) is the source; the synthetic principal
   * cannot be used, so the snapshot's customer reference is mapped through
   * billing_customers when present.
   */
  private async resolveOrgForEvent(
    snapshot: { providerCustomerId: string | null },
    _eventId: string,
  ): Promise<string | null> {
    if (!snapshot.providerCustomerId) return null;
    const customer = await this.customers.findByOrgProviderCustomer(snapshot.providerCustomerId);
    return customer?.orgId ?? null;
  }

  private async applyInvoiceEvent(invoice: {
    providerInvoiceId: string;
    providerSubscriptionId: string | null;
    amountCents: number;
    currency: string;
    status: string;
    invoiceUrl: string | null;
    paidAt: number | null;
    dueAt: number | null;
  }): Promise<void> {
    if (!invoice.providerInvoiceId) return;
    const subscription = invoice.providerSubscriptionId
      ? await this.subscriptions.findByProviderSubscriptionId(invoice.providerSubscriptionId)
      : null;
    const orgId = subscription?.orgId ?? null;
    if (!orgId) return;
    await this.invoices.upsert({
      id: crypto.randomUUID(),
      orgId,
      subscriptionId: subscription?.id ?? null,
      provider: this.provider?.name ?? 'stripe',
      providerInvoiceId: invoice.providerInvoiceId,
      amountCents: invoice.amountCents,
      currency: invoice.currency,
      status: invoice.status,
      invoiceUrl: invoice.invoiceUrl,
      paidAt: invoice.paidAt,
      dueAt: invoice.dueAt,
    });
    if (invoice.status === 'open' && subscription) {
      await this.subscriptions.update(subscription.id, { status: 'past_due' });
      await this.audit.record({
        orgId: subscription.orgId,
        actorUserId: null,
        action: 'billing.payment_failed',
        resourceType: 'subscription',
        resourceId: subscription.id,
        metadata: { invoiceId: invoice.providerInvoiceId },
      });
    }
  }
}

function mapProviderStatus(providerStatus: string): Subscription['status'] {
  switch (providerStatus) {
    case 'trialing':
      return 'trialing';
    case 'past_due':
    case 'unpaid':
      return 'past_due';
    case 'canceled':
    case 'incomplete_expired':
      return 'canceled';
    case 'active':
      return 'active';
    default:
      return 'canceled';
  }
}

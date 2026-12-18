/**
 * Billing + usage repositories (Phase 8). All queries are organization-scoped
 * where tenant context exists; the subscription/webhook paths use unscoped
 * lookups keyed by provider IDs and immediately resolve the owning org.
 */

import { and, desc, eq, sql } from 'drizzle-orm';
import type { Database } from '@/db/client';
import {
  billingCustomers,
  billingEvents,
  invoices,
  subscriptionPlans,
  subscriptions,
  usageCounters,
  usageReservations,
  type BillingEvent,
  type BillingCustomer,
  type Invoice,
  type Subscription,
  type SubscriptionPlan,
  type UsageReservation,
} from '@/db/schema';
import { nowSeconds } from '@/db/clock';

// --- Plans ---------------------------------------------------------------------------

export interface NewPlanRow {
  slug: string;
  name: string;
  description: string;
  priceMonthlyCents: number;
  priceYearlyCents: number;
  currency: string;
  provider: string;
  providerPriceIds: Record<string, string>;
  features: string[];
  limits: Record<string, number>;
}

export class BillingPlanRepository {
  constructor(private readonly db: Database) {}

  async upsertFromCatalog(input: NewPlanRow): Promise<void> {
    const now = nowSeconds();
    await this.db
      .insert(subscriptionPlans)
      .values({
        id: `plan_${input.slug}`,
        isActive: true,
        createdAt: now,
        updatedAt: now,
        ...input,
      })
      .onConflictDoUpdate({
        target: subscriptionPlans.slug,
        set: {
          name: input.name,
          description: input.description,
          priceMonthlyCents: input.priceMonthlyCents,
          priceYearlyCents: input.priceYearlyCents,
          currency: input.currency,
          provider: input.provider,
          providerPriceIds: input.providerPriceIds,
          features: input.features,
          limits: input.limits,
          isActive: true,
          updatedAt: now,
        },
      });
  }

  async findBySlug(slug: string): Promise<SubscriptionPlan | null> {
    const [row] = await this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.slug, slug))
      .limit(1);
    return row ?? null;
  }

  async listActive(): Promise<SubscriptionPlan[]> {
    return this.db
      .select()
      .from(subscriptionPlans)
      .where(eq(subscriptionPlans.isActive, true))
      .orderBy(subscriptionPlans.priceMonthlyCents);
  }
}

// --- Subscriptions -------------------------------------------------------------------

export type SubscriptionStatus =
  'active' | 'trialing' | 'past_due' | 'canceled' | 'grace' | 'expired';

export class SubscriptionRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    planId: string;
    provider: string;
    status: string;
    billingInterval: string;
    currentPeriodStart?: number | null;
    currentPeriodEnd?: number | null;
    providerCustomerId?: string | null;
    providerSubscriptionId?: string | null;
  }): Promise<Subscription> {
    const now = nowSeconds();
    const [row] = await this.db
      .insert(subscriptions)
      .values({
        id: input.id,
        orgId: input.orgId,
        planId: input.planId,
        provider: input.provider,
        status: input.status,
        billingInterval: input.billingInterval,
        currentPeriodStart: input.currentPeriodStart ?? null,
        currentPeriodEnd: input.currentPeriodEnd ?? null,
        providerCustomerId: input.providerCustomerId ?? null,
        providerSubscriptionId: input.providerSubscriptionId ?? null,
        cancelAtPeriodEnd: false,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return row!;
  }

  /**
   * Active-ish subscription for an org (active, trialing, past_due or grace).
   * Expired/canceled rows are history and never current.
   */
  async findCurrentByOrg(orgId: string): Promise<Subscription | null> {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.orgId, orgId),
          sql`${subscriptions.status} NOT IN ('canceled', 'expired')`,
        ),
      )
      .orderBy(desc(subscriptions.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** Marks every other current subscription of the org as superseded. */
  async supersedeOthers(orgId: string, keepId: string): Promise<void> {
    await this.db
      .update(subscriptions)
      .set({ status: 'expired', updatedAt: nowSeconds() })
      .where(
        and(
          eq(subscriptions.orgId, orgId),
          sql`${subscriptions.id} != ${keepId}`,
          sql`${subscriptions.status} NOT IN ('canceled', 'expired')`,
        ),
      );
  }

  async findByProviderSubscriptionId(id: string): Promise<Subscription | null> {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.providerSubscriptionId, id))
      .limit(1);
    return row ?? null;
  }

  async findById(id: string): Promise<Subscription | null> {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.id, id))
      .limit(1);
    return row ?? null;
  }

  async update(id: string, patch: Partial<Subscription>): Promise<void> {
    await this.db
      .update(subscriptions)
      .set({ ...patch, updatedAt: nowSeconds() })
      .where(eq(subscriptions.id, id));
  }

  async history(orgId: string, limit = 20): Promise<Subscription[]> {
    return this.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.orgId, orgId))
      .orderBy(desc(subscriptions.createdAt))
      .limit(limit);
  }
}

// --- Customers / invoices / events ---------------------------------------------------

export class BillingCustomerRepository {
  constructor(private readonly db: Database) {}

  async ensure(orgId: string, provider: string, providerCustomerId: string): Promise<void> {
    const now = nowSeconds();
    await this.db
      .insert(billingCustomers)
      .values({
        id: crypto.randomUUID(),
        orgId,
        provider,
        providerCustomerId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [billingCustomers.orgId, billingCustomers.provider],
        set: { providerCustomerId, updatedAt: now },
      });
  }

  async findByOrgProviderCustomer(providerCustomerId: string): Promise<BillingCustomer | null> {
    const [row] = await this.db
      .select()
      .from(billingCustomers)
      .where(eq(billingCustomers.providerCustomerId, providerCustomerId))
      .limit(1);
    return row ?? null;
  }

  async findByOrg(orgId: string, provider: string): Promise<BillingCustomer | null> {
    const [row] = await this.db
      .select()
      .from(billingCustomers)
      .where(and(eq(billingCustomers.orgId, orgId), eq(billingCustomers.provider, provider)))
      .limit(1);
    return row ?? null;
  }
}

export class InvoiceRepository {
  constructor(private readonly db: Database) {}

  async upsert(input: {
    id: string;
    orgId: string;
    subscriptionId: string | null;
    provider: string;
    providerInvoiceId: string;
    amountCents: number;
    currency: string;
    status: string;
    invoiceUrl: string | null;
    paidAt: number | null;
    dueAt: number | null;
  }): Promise<void> {
    await this.db
      .insert(invoices)
      .values({ createdAt: nowSeconds(), ...input })
      .onConflictDoUpdate({
        target: [invoices.provider, invoices.providerInvoiceId],
        set: {
          status: input.status,
          invoiceUrl: input.invoiceUrl,
          paidAt: input.paidAt,
        },
      });
  }

  async listByOrg(orgId: string, limit = 50): Promise<Invoice[]> {
    return this.db
      .select()
      .from(invoices)
      .where(eq(invoices.orgId, orgId))
      .orderBy(desc(invoices.createdAt))
      .limit(limit);
  }
}

export class BillingEventRepository {
  constructor(private readonly db: Database) {}

  /**
   * Persists a provider event. Returns the stored row, or null when the
   * (provider, provider_event_id) pair was already recorded — the webhook
   * caller treats null as "duplicate delivery, already handled".
   */
  async recordIfNew(input: {
    orgId: string | null;
    provider: string;
    providerEventId: string;
    eventType: string;
    payload: unknown;
  }): Promise<BillingEvent | null> {
    const [row] = await this.db
      .insert(billingEvents)
      .values({
        ...input,
        payload: input.payload as Record<string, unknown>,
        id: crypto.randomUUID(),
        processingStatus: 'processing',
        createdAt: nowSeconds(),
      })
      .onConflictDoNothing()
      .returning();
    return row ?? null;
  }

  async markProcessed(id: string): Promise<void> {
    await this.db
      .update(billingEvents)
      .set({ processingStatus: 'processed', processedAt: nowSeconds(), errorMessage: null })
      .where(eq(billingEvents.id, id));
  }

  async markFailed(id: string, errorMessage: string): Promise<void> {
    await this.db
      .update(billingEvents)
      .set({ processingStatus: 'failed', processedAt: nowSeconds(), errorMessage })
      .where(eq(billingEvents.id, id));
  }
}

// --- Usage counters / reservations ---------------------------------------------------

export interface UsageCounterView {
  metric: string;
  periodStart: number;
  periodEnd: number;
  consumed: number;
  reserved: number;
}

export class UsageCounterRepository {
  constructor(private readonly db: Database) {}

  async ensureRow(
    orgId: string,
    metric: string,
    periodStart: number,
    periodEnd: number,
  ): Promise<void> {
    await this.db
      .insert(usageCounters)
      .values({
        id: crypto.randomUUID(),
        orgId,
        metric,
        periodStart,
        periodEnd,
        consumed: 0,
        reserved: 0,
        updatedAt: nowSeconds(),
      })
      .onConflictDoNothing();
  }

  /**
   * Atomic quota reservation. The conditional UPDATE guarantees concurrent
   * requests cannot push consumption past the hard limit: the WHERE clause is
   * evaluated against the row's current values under SQLite's write lock.
   * Returns true when the reservation was granted.
   */
  async tryReserve(
    orgId: string,
    metric: string,
    quantity: number,
    periodStart: number,
    periodEnd: number,
    hardLimit: number,
  ): Promise<boolean> {
    await this.ensureRow(orgId, metric, periodStart, periodEnd);
    const result = await this.db
      .update(usageCounters)
      .set({ reserved: sql`${usageCounters.reserved} + ${quantity}`, updatedAt: nowSeconds() })
      .where(
        and(
          eq(usageCounters.orgId, orgId),
          eq(usageCounters.metric, metric),
          eq(usageCounters.periodStart, periodStart),
          hardLimit === -1
            ? sql`${usageCounters.consumed} + ${usageCounters.reserved} + ${quantity} >= 0`
            : sql`${usageCounters.consumed} + ${usageCounters.reserved} + ${quantity} <= ${hardLimit}`,
        ),
      )
      .returning({ id: usageCounters.id });
    return result.length > 0;
  }

  async commit(
    orgId: string,
    metric: string,
    periodStart: number,
    quantity: number,
  ): Promise<void> {
    await this.db
      .update(usageCounters)
      .set({
        consumed: sql`${usageCounters.consumed} + ${quantity}`,
        reserved: sql`MAX(${usageCounters.reserved} - ${quantity}, 0)`,
        updatedAt: nowSeconds(),
      })
      .where(
        and(
          eq(usageCounters.orgId, orgId),
          eq(usageCounters.metric, metric),
          eq(usageCounters.periodStart, periodStart),
        ),
      );
  }

  async release(
    orgId: string,
    metric: string,
    periodStart: number,
    quantity: number,
  ): Promise<void> {
    await this.db
      .update(usageCounters)
      .set({
        reserved: sql`MAX(${usageCounters.reserved} - ${quantity}, 0)`,
        updatedAt: nowSeconds(),
      })
      .where(
        and(
          eq(usageCounters.orgId, orgId),
          eq(usageCounters.metric, metric),
          eq(usageCounters.periodStart, periodStart),
        ),
      );
  }

  async listByOrgAndPeriod(orgId: string, periodStart: number): Promise<UsageCounterView[]> {
    return this.db
      .select({
        metric: usageCounters.metric,
        periodStart: usageCounters.periodStart,
        periodEnd: usageCounters.periodEnd,
        consumed: usageCounters.consumed,
        reserved: usageCounters.reserved,
      })
      .from(usageCounters)
      .where(and(eq(usageCounters.orgId, orgId), eq(usageCounters.periodStart, periodStart)));
  }
}

export class UsageReservationRepository {
  constructor(private readonly db: Database) {}

  async create(input: {
    id: string;
    orgId: string;
    jobId: string | null;
    metric: string;
    quantity: number;
    idempotencyKey: string | null;
  }): Promise<UsageReservation> {
    const [row] = await this.db
      .insert(usageReservations)
      .values({
        status: 'reserved',
        createdAt: nowSeconds(),
        ...input,
      })
      .onConflictDoNothing()
      .returning();
    return row ?? null!;
  }

  async findByIdempotencyKey(key: string): Promise<UsageReservation | null> {
    const [row] = await this.db
      .select()
      .from(usageReservations)
      .where(eq(usageReservations.idempotencyKey, key))
      .limit(1);
    return row ?? null;
  }

  async findById(id: string): Promise<UsageReservation | null> {
    const [row] = await this.db
      .select()
      .from(usageReservations)
      .where(eq(usageReservations.id, id))
      .limit(1);
    return row ?? null;
  }

  async markStatus(id: string, status: 'committed' | 'released'): Promise<void> {
    const now = nowSeconds();
    await this.db
      .update(usageReservations)
      .set(status === 'committed' ? { status, committedAt: now } : { status, releasedAt: now })
      .where(eq(usageReservations.id, id));
  }
}

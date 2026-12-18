/**
 * Centralized usage metering, entitlements and quota enforcement (Phase 8).
 *
 * Every SEO module goes through this service for quota checks — no module
 * implements its own limits. Enforcement model:
 *
 * 1. `resolveEntitlements(orgId)` resolves the org's plan limits from its
 *    active subscription (grace-aware, defaulting to Free).
 * 2. `checkQuota` reports usage without side effects.
 * 3. `reserve` atomically reserves quota against the hard limit; concurrent
 *    requests cannot exceed it (conditional UPDATE under SQLite's write lock).
 * 4. `commit` records actual consumption on success; `release` returns
 *    unused reservations when an operation fails or is never dispatched.
 * 5. Usage beyond the soft thresholds is surfaced via `overview` warnings —
 *    hard limits are never silently bypassed.
 *
 * Count-based metrics (projects, tracked_keywords) are enforced by comparing
 * the live resource count against the plan limit via `enforceCountLimit`.
 */

import { QuotaExceededError } from '@/server/domain/errors';
import {
  DEFAULT_PLAN_SLUG,
  USAGE_HARD_LIMIT,
  USAGE_WARNING_THRESHOLDS,
  UNLIMITED,
  findPlan,
  monthPeriodEnd,
  monthPeriodStart,
  type PlanLimits,
  type UsageMetric,
} from '@/server/billing/plans';
import type {
  BillingPlanRepository,
  SubscriptionRepository,
  UsageCounterRepository,
  UsageCounterView,
  UsageReservationRepository,
} from '@/server/infrastructure/db/billing-repository';

export interface MetricUsage {
  metric: UsageMetric;
  consumed: number;
  reserved: number;
  limit: number;
  percent: number;
  warnings: number[];
  exhausted: boolean;
}

export interface UsageOverview {
  planSlug: string;
  status: string;
  periodStart: number;
  periodEnd: number;
  metrics: MetricUsage[];
  upcomingResetAt: number;
}

export interface Entitlements {
  planSlug: string;
  status: string;
  limits: PlanLimits;
}

export interface Reservation {
  id: string;
  metric: UsageMetric;
  quantity: number;
  periodStart: number;
}

export class UsageService {
  constructor(
    private readonly plans: BillingPlanRepository,
    private readonly subscriptions: SubscriptionRepository,
    private readonly counters: UsageCounterRepository,
    private readonly reservations: UsageReservationRepository,
  ) {}

  async resolveEntitlements(orgId: string): Promise<Entitlements> {
    const subscription = await this.subscriptions.findCurrentByOrg(orgId);
    if (!subscription || subscription.status === 'canceled' || subscription.status === 'expired') {
      // Expired subscriptions keep working until the grace window closes;
      // findCurrentByOrg returns the latest row, so grace is derived here.
      const inGrace =
        subscription?.currentPeriodEnd !== undefined &&
        subscription?.currentPeriodEnd !== null &&
        Math.floor(Date.now() / 1000) <= subscription.currentPeriodEnd + 7 * 86_400;
      if (!subscription || !inGrace) {
        const free = findPlan(DEFAULT_PLAN_SLUG);
        return {
          planSlug: DEFAULT_PLAN_SLUG,
          status: subscription ? 'expired' : 'active',
          limits: free!.limits,
        };
      }
    }
    const plan = await this.plans.findBySlug(subscription.planId.replace(/^plan_/, ''));
    const fallback = findPlan(subscription.planId.replace(/^plan_/, ''));
    const limits = (plan?.limits ??
      fallback?.limits ??
      findPlan(DEFAULT_PLAN_SLUG)!.limits) as PlanLimits;
    const status =
      (subscription.status === 'canceled' || subscription.status === 'past_due') &&
      subscription.currentPeriodEnd !== null &&
      Math.floor(Date.now() / 1000) <= subscription.currentPeriodEnd + 7 * 86_400
        ? 'grace'
        : subscription.status;
    return { planSlug: subscription.planId.replace(/^plan_/, ''), status, limits };
  }

  async checkQuota(orgId: string, metric: UsageMetric, quantity = 1): Promise<MetricUsage> {
    const { limits } = await this.resolveEntitlements(orgId);
    const now = Math.floor(Date.now() / 1000);
    const periodStart = monthPeriodStart(now);
    const limit = limits[metric];
    const rows = await this.counters.listByOrgAndPeriod(orgId, periodStart);
    const row = rows.find((r) => r.metric === metric);
    const used = (row?.consumed ?? 0) + (row?.reserved ?? 0);
    const percent = limit === UNLIMITED ? 0 : Math.min(used / limit, 1);
    return {
      metric,
      consumed: row?.consumed ?? 0,
      reserved: row?.reserved ?? 0,
      limit,
      percent: Math.round(percent * 100),
      warnings: USAGE_WARNING_THRESHOLDS.filter((threshold) => percent >= threshold).map(
        (threshold) => Math.round(threshold * 100),
      ),
      exhausted: limit !== UNLIMITED && used + quantity > limit,
    };
  }

  /**
   * Atomically reserves quota. Throws QuotaExceededError when the hard limit
   * would be crossed. Idempotent per idempotencyKey: a repeated call returns
   * the original reservation without double-counting.
   */
  async reserve(
    orgId: string,
    metric: UsageMetric,
    quantity: number,
    options: { jobId?: string | null; idempotencyKey?: string | null } = {},
  ): Promise<Reservation> {
    const { limits } = await this.resolveEntitlements(orgId);
    const now = Math.floor(Date.now() / 1000);
    const periodStart = monthPeriodStart(now);
    const periodEnd = monthPeriodEnd(now);
    const limit = limits[metric];

    if (options.idempotencyKey) {
      const existing = await this.reservations.findByIdempotencyKey(options.idempotencyKey);
      if (existing && existing.status === 'reserved') {
        return {
          id: existing.id,
          metric: existing.metric as UsageMetric,
          quantity: existing.quantity,
          periodStart,
        };
      }
    }

    const granted = await this.counters.tryReserve(
      orgId,
      metric,
      quantity,
      periodStart,
      periodEnd,
      limit,
    );
    if (!granted) {
      throw new QuotaExceededError(
        `Monthly ${metric.replace(/_/g, ' ')} allowance reached. Upgrade your subscription or wait for the next billing period.`,
        metric,
        limit,
      );
    }
    const reservation = await this.reservations.create({
      id: crypto.randomUUID(),
      orgId,
      jobId: options.jobId ?? null,
      metric,
      quantity,
      idempotencyKey: options.idempotencyKey ?? null,
    });
    return { id: reservation.id, metric, quantity, periodStart };
  }

  /** Records actual consumption after a successful operation. */
  async commit(orgId: string, reservation: Reservation): Promise<void> {
    const stored = await this.reservations.findById(reservation.id);
    if (!stored || stored.status !== 'reserved') return;
    await this.counters.commit(
      orgId,
      reservation.metric,
      reservation.periodStart,
      reservation.quantity,
    );
    await this.reservations.markStatus(reservation.id, 'committed');
  }

  /** Returns unused quota when an operation fails or is skipped. */
  async release(orgId: string, reservation: Reservation): Promise<void> {
    const stored = await this.reservations.findById(reservation.id);
    if (!stored || stored.status !== 'reserved') return;
    await this.counters.release(
      orgId,
      reservation.metric,
      reservation.periodStart,
      reservation.quantity,
    );
    await this.reservations.markStatus(reservation.id, 'released');
  }

  /**
   * Count-based enforcement for resources whose current total is queryable
   * (projects, tracked keywords). `current` must be the live server-side count.
   */
  enforceCountLimit(
    metric: UsageMetric,
    current: number,
    pending: number,
    entitlements: Entitlements,
  ): void {
    const limit = entitlements.limits[metric];
    if (limit === UNLIMITED) return;
    if (current + pending > limit) {
      throw new QuotaExceededError(
        `Your plan allows ${limit} ${metric.replace(/_/g, ' ')}. Upgrade your subscription to add more.`,
        metric,
        limit,
      );
    }
  }

  async overview(orgId: string, metricKeys: UsageMetric[]): Promise<UsageOverview> {
    const { limits, planSlug, status } = await this.resolveEntitlements(orgId);
    const now = Math.floor(Date.now() / 1000);
    const periodStart = monthPeriodStart(now);
    const rows = await this.counters.listByOrgAndPeriod(orgId, periodStart);
    const metrics = metricKeys.map((metric) => {
      const row: UsageCounterView | undefined = rows.find((r) => r.metric === metric);
      const limit = limits[metric];
      const used = (row?.consumed ?? 0) + (row?.reserved ?? 0);
      const percent = limit === UNLIMITED ? 0 : Math.min(used / limit, 1);
      return {
        metric,
        consumed: row?.consumed ?? 0,
        reserved: row?.reserved ?? 0,
        limit,
        percent: Math.round(percent * 100),
        warnings: USAGE_WARNING_THRESHOLDS.filter((threshold) => percent >= threshold).map(
          (threshold) => Math.round(threshold * 100),
        ),
        exhausted: limit !== UNLIMITED && used >= limit,
      };
    });
    return {
      planSlug,
      status,
      periodStart,
      periodEnd: monthPeriodEnd(now),
      metrics,
      upcomingResetAt: monthPeriodEnd(now),
    };
  }

  hardLimitFraction(): number {
    return USAGE_HARD_LIMIT;
  }
}

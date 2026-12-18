/**
 * Centralized plan and entitlement configuration (Phase 8).
 *
 * This module is the single source of truth for commercial plans and their
 * numerical limits. Nothing else in the application hardcodes plan limits.
 * The catalog is mirrored into the `subscription_plans` table by
 * PlanService.ensureSeeded() so subscriptions have a stable FK target;
 * the in-code catalog stays authoritative for limits (change limits here).
 */

export type UsageMetric =
  | 'projects'
  | 'tracked_keywords'
  | 'rank_checks'
  | 'keyword_research_requests'
  | 'site_audits'
  | 'backlink_analyses'
  | 'ai_visibility_runs'
  | 'exports';

export type PlanLimits = Record<UsageMetric, number> & {
  /** Monthly provider cost ceiling in USD cents. 0 = unlimited (Free plan has no paid usage). */
  providerCostCeilingCents: number;
};

export interface PlanDefinition {
  slug: string;
  name: string;
  description: string;
  priceMonthlyCents: number;
  priceYearlyCents: number;
  currency: string;
  features: string[];
  limits: PlanLimits;
}

export const UNLIMITED = -1;

/** Warnings at 70% / 90% and a hard limit at 100% — all configurable. */
export const USAGE_WARNING_THRESHOLDS = [0.7, 0.9] as const;
export const USAGE_HARD_LIMIT = 1.0;

/** Grace period (days) during which an expired/past-due subscription keeps working. */
export const GRACE_PERIOD_DAYS = 7;

export const PLAN_CATALOG: PlanDefinition[] = [
  {
    slug: 'free',
    name: 'Free',
    description: 'Try OpenSeoTracker with tight limits.',
    priceMonthlyCents: 0,
    priceYearlyCents: 0,
    currency: 'usd',
    features: ['1 project', '20 tracked keywords', 'Basic exports'],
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
  },
  {
    slug: 'starter',
    name: 'Starter',
    description: 'For solo site owners getting serious about SEO.',
    priceMonthlyCents: 1900,
    priceYearlyCents: 19000,
    currency: 'usd',
    features: ['3 projects', '500 tracked keywords', 'Extended history', 'Standard exports'],
    limits: {
      projects: 3,
      tracked_keywords: 500,
      rank_checks: 5_000,
      keyword_research_requests: 200,
      site_audits: 20,
      backlink_analyses: 30,
      ai_visibility_runs: 100,
      exports: 50,
      providerCostCeilingCents: 2_000,
    },
  },
  {
    slug: 'professional',
    name: 'Professional',
    description: 'Advanced tracking and analysis for growing teams.',
    priceMonthlyCents: 4900,
    priceYearlyCents: 49000,
    currency: 'usd',
    features: [
      '10 projects',
      '5,000 tracked keywords',
      'More frequent tracking',
      'Priority exports',
    ],
    limits: {
      projects: 10,
      tracked_keywords: 5_000,
      rank_checks: 50_000,
      keyword_research_requests: 1_000,
      site_audits: 100,
      backlink_analyses: 200,
      ai_visibility_runs: 1_000,
      exports: 500,
      providerCostCeilingCents: 10_000,
    },
  },
  {
    slug: 'agency',
    name: 'Agency',
    description: 'High-capacity limits for client work at scale.',
    priceMonthlyCents: 14900,
    priceYearlyCents: 149000,
    currency: 'usd',
    features: [
      'Unlimited-ish projects',
      '50,000 tracked keywords',
      'Highest provider usage',
      'Priority processing',
    ],
    limits: {
      projects: 100,
      tracked_keywords: 50_000,
      rank_checks: 500_000,
      keyword_research_requests: 10_000,
      site_audits: 1_000,
      backlink_analyses: 2_000,
      ai_visibility_runs: 10_000,
      exports: 5_000,
      providerCostCeilingCents: 50_000,
    },
  },
];

export const DEFAULT_PLAN_SLUG = 'free';

export function findPlan(slug: string): PlanDefinition | undefined {
  return PLAN_CATALOG.find((plan) => plan.slug === slug);
}

/** Start of the current monthly billing window (UTC, first of month). */
export function monthPeriodStart(nowSeconds: number): number {
  const date = new Date(nowSeconds * 1000);
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000);
}

/** End of the current monthly billing window (exclusive, seconds). */
export function monthPeriodEnd(nowSeconds: number): number {
  const date = new Date(nowSeconds * 1000);
  return Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) / 1000);
}

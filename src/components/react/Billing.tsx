import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, apiFetch, apiPost } from '@/lib/api-client';
import { EmptyState, ErrorState, LoadingState } from './states';

/**
 * Billing + usage dashboard (Phase 8). All figures come from persisted
 * subscription and usage-counter rows; checkout and the customer portal are
 * hosted by the payment provider and only open when it is configured.
 */

interface Plan {
  slug: string;
  name: string;
  description: string;
  priceMonthlyCents: number;
  priceYearlyCents: number;
  currency: string;
  features: string[];
}

interface Subscription {
  planSlug: string;
  status: string;
  billingInterval: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: number | null;
}

interface Invoice {
  id: string;
  amountCents: number;
  currency: string;
  status: string;
  invoiceUrl: string | null;
  paidAt: number | null;
  createdAt: number;
}

interface MetricUsage {
  metric: string;
  consumed: number;
  reserved: number;
  limit: number;
  percent: number;
  warnings: number[];
  exhausted: boolean;
  unlimited: boolean;
}

interface UsageOverview {
  planSlug: string;
  status: string;
  metrics: MetricUsage[];
  upcomingResetAt: number;
}

const STATUS_LABELS: Record<string, string> = {
  active: 'Active',
  trialing: 'Trial',
  past_due: 'Payment failed',
  canceled: 'Canceled',
  grace: 'Grace period',
  expired: 'Expired',
};

function money(cents: number, currency: string): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: currency.toUpperCase(),
  }).format(cents / 100);
}

export default function Billing({ orgId }: { orgId: string }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [usage, setUsage] = useState<UsageOverview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const org = `orgId=${encodeURIComponent(orgId)}`;
    try {
      const [planData, subData, invoiceData, usageData] = await Promise.all([
        apiFetch<{ plans: Plan[] }>(`/api/billing/plans?${org}`),
        apiFetch<{ subscription: Subscription }>(`/api/billing/subscription?${org}`),
        apiFetch<{ invoices: Invoice[] }>(`/api/billing/invoices?${org}`),
        apiFetch<{ overview: UsageOverview }>(`/api/usage?${org}`),
      ]);
      setPlans(planData.plans);
      setSubscription(subData.subscription);
      setInvoices(invoiceData.invoices);
      setUsage(usageData.overview);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load billing data');
    }
  }, [orgId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load]);

  const checkout = useCallback(
    async (planSlug: string, interval: 'monthly' | 'yearly') => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const origin = window.location.origin;
        const data = await apiPost<{ url: string }>('/api/billing/checkout', {
          orgId,
          planSlug,
          interval,
          successUrl: `${origin}/dashboard/billing`,
          cancelUrl: `${origin}/dashboard/billing`,
        });
        window.location.href = data.url;
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Checkout is not available');
        setBusy(false);
      }
    },
    [orgId],
  );

  const openPortal = useCallback(async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const origin = window.location.origin;
      const data = await apiPost<{ url: string }>('/api/billing/portal', {
        orgId,
        returnUrl: `${origin}/dashboard/billing`,
      });
      window.location.href = data.url;
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Billing portal is not available');
      setBusy(false);
    }
  }, [orgId]);

  if (error && !plans) return <ErrorState message={error} />;
  if (!plans || !subscription || !usage) return <LoadingState label="Loading billing" />;

  return (
    <div className="space-y-8">
      {error && <ErrorState message={error} />}
      {notice && (
        <p className="rounded-md bg-green-50 px-4 py-3 text-sm text-green-800">{notice}</p>
      )}

      <section className="rounded-lg border border-border p-5">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Current subscription</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Plan <span className="font-medium text-foreground">{subscription.planSlug}</span> ·{' '}
              {STATUS_LABELS[subscription.status] ?? subscription.status}
              {subscription.currentPeriodEnd
                ? ` · renews ${new Date(subscription.currentPeriodEnd * 1000).toLocaleDateString()}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={openPortal}
            disabled={busy}
            className="rounded-md border border-input px-3 py-1.5 text-sm font-medium hover:bg-muted/40 disabled:opacity-50"
          >
            Manage payment methods
          </button>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Usage this billing period</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Resets {new Date(usage.upcomingResetAt * 1000).toLocaleDateString()}
        </p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {usage.metrics.map((metric) => (
            <div key={metric.metric} className="rounded-lg border border-border p-4">
              <div className="flex justify-between text-sm">
                <span className="font-medium">{metric.metric.replace(/_/g, ' ')}</span>
                <span className="text-muted-foreground">
                  {metric.consumed + metric.reserved} / {metric.unlimited ? '∞' : metric.limit}
                </span>
              </div>
              <div className="mt-2 h-1.5 rounded bg-muted">
                <div
                  className={`h-1.5 rounded ${metric.exhausted ? 'bg-red-500' : metric.percent >= 90 ? 'bg-amber-500' : 'bg-accent0'}`}
                  style={{ width: `${Math.min(metric.percent, 100)}%` }}
                />
              </div>
              {metric.exhausted && (
                <p className="mt-2 text-xs text-red-600">
                  You have reached your monthly {metric.metric.replace(/_/g, ' ')} allowance.
                  Upgrade your subscription or wait until your next billing period.
                </p>
              )}
              {!metric.exhausted && metric.warnings.length > 0 && (
                <p className="mt-2 text-xs text-amber-600">
                  {metric.percent}% of your allowance used
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Plans</h2>
        <div className="mt-4 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {plans.map((plan) => (
            <div
              key={plan.slug}
              className={`rounded-lg border p-5 ${plan.slug === subscription.planSlug ? 'border-primary bg-accent/40' : 'border-border'}`}
            >
              <h3 className="font-semibold">{plan.name}</h3>
              <p className="mt-1 text-2xl font-bold">
                {money(plan.priceMonthlyCents, plan.currency)}
                <span className="text-sm font-normal text-muted-foreground">/mo</span>
              </p>
              <p className="mt-2 min-h-10 text-sm text-muted-foreground">{plan.description}</p>
              <ul className="mt-3 space-y-1 text-sm text-muted-foreground">
                {plan.features.map((feature) => (
                  <li key={feature}>· {feature}</li>
                ))}
              </ul>
              {plan.slug !== 'free' && plan.slug !== subscription.planSlug && (
                <div className="mt-4 space-y-2">
                  <button
                    type="button"
                    onClick={() => void checkout(plan.slug, 'monthly')}
                    disabled={busy}
                    className="w-full rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                  >
                    Upgrade monthly
                  </button>
                  <button
                    type="button"
                    onClick={() => void checkout(plan.slug, 'yearly')}
                    disabled={busy}
                    className="w-full rounded-md border border-input px-3 py-1.5 text-sm font-medium hover:bg-muted/40 disabled:opacity-50"
                  >
                    Yearly ({money(plan.priceYearlyCents, plan.currency)})
                  </button>
                </div>
              )}
              {plan.slug === subscription.planSlug && (
                <p className="mt-4 rounded bg-accent px-2 py-1 text-center text-xs font-medium text-accent-foreground">
                  Current plan
                </p>
              )}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">Billing history</h2>
        {invoices && invoices.length > 0 ? (
          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2">Date</th>
                <th className="py-2">Amount</th>
                <th className="py-2">Status</th>
                <th className="py-2">Invoice</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((invoice) => (
                <tr key={invoice.id} className="border-b">
                  <td className="py-2">
                    {new Date(invoice.createdAt * 1000).toLocaleDateString()}
                  </td>
                  <td className="py-2">{money(invoice.amountCents, invoice.currency)}</td>
                  <td className="py-2">{invoice.status}</td>
                  <td className="py-2">
                    {invoice.invoiceUrl ? (
                      <a
                        href={invoice.invoiceUrl}
                        className="text-primary hover:underline"
                        target="_blank"
                        rel="noreferrer"
                      >
                        View
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <EmptyState title="No invoices yet" />
        )}
      </section>
    </div>
  );
}

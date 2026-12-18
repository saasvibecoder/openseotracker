import { useEffect, useState } from 'react';
import { apiFetch, ApiClientError } from '@/lib/api-client';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { EmptyState } from '@/components/react/states';

interface OrgSummary {
  id: string;
  name: string;
  role: string;
}

interface ProjectSummary {
  id: string;
  name: string;
  slug: string;
}

interface UsageMetric {
  metric: string;
  label?: string;
  used: number;
  limit: number;
  unlimited?: boolean;
}

interface UsageResponse {
  overview: { metrics: UsageMetric[] };
  subscription: { planSlug?: string; planName?: string; status?: string };
}

function formatMetric(metric: string): string {
  return metric
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Dashboard overview: loads the active organization's real project count and
 * usage entitlements from the API. Renders proper loading, error and empty
 * states — never fabricated metrics.
 */
export default function DashboardOverview({ initialOrgId }: { initialOrgId: string | null }) {
  const [org, setOrg] = useState<OrgSummary | null>(null);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [metrics, setMetrics] = useState<UsageMetric[] | null>(null);
  const [planName, setPlanName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const orgs = await apiFetch<OrgSummary[]>('/api/organizations');
        if (cancelled) return;
        const query = new URLSearchParams(window.location.search);
        const active = orgs.find((o) => o.id === (initialOrgId ?? query.get('orgId'))) ?? orgs[0];
        if (!active) {
          setProjects([]);
          setMetrics([]);
          return;
        }
        setOrg(active);
        const [projectList, usage] = await Promise.all([
          apiFetch<ProjectSummary[]>(`/api/organizations/${active.id}/projects`),
          apiFetch<UsageResponse>(`/api/usage?orgId=${active.id}`).catch(() => null),
        ]);
        if (cancelled) return;
        setProjects(projectList);
        setMetrics(usage?.overview.metrics ?? null);
        setPlanName(usage?.subscription.planName ?? null);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof ApiClientError ? err.message : 'Could not load workspace data.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [initialOrgId]);

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  }

  const projectCount = projects?.length;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">
            {org ? org.name : 'Workspace'}
            {planName && (
              <span className="ml-2 rounded-full bg-accent px-2 py-0.5 align-middle text-xs font-medium text-accent-foreground">
                {planName} plan
              </span>
            )}
          </CardTitle>
          <CardDescription>Live data from your active organization.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <MetricCard
            label="Projects"
            value={projectCount === undefined ? null : String(projectCount)}
            loading={projects === null}
          />
          <MetricCard
            label="Tracked keywords used"
            value={
              metrics
                ? formatUsed(metrics.find((m) => m.metric === 'tracked_keywords') ?? null)
                : null
            }
            loading={metrics === null}
          />
          <MetricCard
            label="Rank checks this period"
            value={
              metrics ? formatUsed(metrics.find((m) => m.metric === 'rank_checks') ?? null) : null
            }
            loading={metrics === null}
          />
        </CardContent>
      </Card>

      {projects !== null && projects.length === 0 && (
        <EmptyState
          title="No project yet"
          description="Create your first project to start organizing tracking work. Projects live inside your active organization."
          action={{ label: 'Go to projects', href: '/dashboard/projects' }}
        />
      )}

      {metrics && metrics.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Usage this period</CardTitle>
            <CardDescription>
              Quotas enforced server-side at 100% — hard stops, no overage.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {metrics.map((metric) => (
              <UsageBar key={metric.metric} metric={metric} />
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function formatUsed(metric: UsageMetric | null): string {
  if (!metric) return '—';
  if (metric.unlimited) return `${metric.used} / ∞`;
  return `${metric.used} / ${metric.limit}`;
}

function MetricCard({
  label,
  value,
  loading,
}: {
  label: string;
  value: string | null;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="rounded-lg border border-border bg-background p-4">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="mt-2 h-7 w-12" />
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-border bg-background p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-bold text-foreground">{value ?? '—'}</p>
    </div>
  );
}

function UsageBar({ metric }: { metric: UsageMetric }) {
  const pct =
    metric.unlimited || metric.limit <= 0
      ? 0
      : Math.min(100, Math.round((metric.used / metric.limit) * 100));
  const exhausted = !metric.unlimited && metric.limit > 0 && metric.used >= metric.limit;
  const warning = !exhausted && pct >= 70;
  return (
    <div>
      <div className="flex items-center justify-between text-sm">
        <span className="text-foreground">{formatMetric(metric.metric)}</span>
        <span className={exhausted ? 'font-medium text-destructive' : 'text-muted-foreground'}>
          {formatUsed(metric)}
          {exhausted && ' — limit reached'}
        </span>
      </div>
      <div
        className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={formatMetric(metric.metric)}
      >
        <div
          className={`h-full rounded-full transition-all ${
            exhausted ? 'bg-destructive' : warning ? 'bg-warning' : 'bg-primary'
          }`}
          style={{ width: `${metric.unlimited ? 0 : pct}%` }}
        />
      </div>
    </div>
  );
}

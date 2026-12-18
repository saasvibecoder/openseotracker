import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, apiDelete, apiFetch, apiPatch, apiPost } from '@/lib/api-client';
import { EmptyState, ErrorState, LoadingState } from './states';

/**
 * Competitor analysis interface (Phase 4).
 *
 * Presentational island: renders forms/tables and calls the authenticated
 * competitor-analysis API. Long analyses run asynchronously — the UI starts
 * a run and polls the run status endpoint. Unavailable metrics show "—".
 */

type Tab = 'overview' | 'discovery' | 'competitors' | 'gaps' | 'opportunities' | 'runs';

interface CompetitorConfig {
  id: string;
  name: string;
  targetDomain: string;
  locationName: string;
  languageCode: string;
  status: string;
}

interface DomainSnapshot {
  domain: string;
  sourceType: string;
  organicKeywordCount: number | null;
  organicEstimatedTraffic: number | null;
  paidKeywordCount: number | null;
  retrievedAt: number;
}

interface CompetitorRow {
  id: string;
  domain: string;
  displayName: string | null;
  competitorType: string;
  discoverySource: string;
  relevanceStatus: string;
  monitoringStatus: string;
}

interface DiscoveryResult {
  id: string;
  domain: string;
  relevanceStatus: string;
  metrics: { organicKeywordCount: number | null; organicEstimatedTraffic: number | null } | null;
}

interface AnalysisRun {
  id: string;
  runType: string;
  status: string;
  resultSummary: Record<string, unknown> | null;
  providerCost: string | null;
  errorCode: string | null;
  createdAt: number;
  completedAt: number | null;
}

interface GapRow {
  keyword: string;
  competitorDomain: string;
  keywordCategory: string;
  targetPosition: number | null;
  competitorPosition: number | null;
  searchVolume: number | null;
  opportunityScore: number | null;
}

interface OpportunityRow {
  id: string;
  keyword: string;
  opportunityType: string;
  opportunityScore: number | null;
  status: string;
  priority: number | null;
  notes: string | null;
}

function metric(value: number | null, suffix = ''): string {
  return value === null ? '—' : `${value}${suffix}`;
}

function formatDate(seconds: number | null): string {
  if (seconds === null) return '—';
  return new Date(seconds * 1000).toLocaleString();
}

export interface CompetitorAnalysisProps {
  orgId: string;
  projectId: string | null;
}

export default function CompetitorAnalysis({ orgId, projectId }: CompetitorAnalysisProps) {
  const [tab, setTab] = useState<Tab>('overview');
  const [configs, setConfigs] = useState<CompetitorConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const selectedConfig = configs.find((c) => c.id === selectedConfigId) ?? null;

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: CompetitorConfig[] }>(
        `/api/competitor-analysis/configs?orgId=${encodeURIComponent(orgId)}`,
      );
      setConfigs(data.items);
      setSelectedConfigId((prev) =>
        prev && data.items.some((c) => c.id === prev) ? prev : (data.items[0]?.id ?? null),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load configurations');
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await loadConfigs();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadConfigs]);

  const tabs: { key: Tab; label: string }[] = [
    { key: 'overview', label: 'Domain Comparison' },
    { key: 'discovery', label: 'Discovery' },
    { key: 'competitors', label: 'Competitors' },
    { key: 'gaps', label: 'Keyword Gap' },
    { key: 'opportunities', label: 'Opportunities' },
    { key: 'runs', label: 'Runs' },
  ];

  return (
    <div>
      {error && (
        <div className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {error}
        </div>
      )}

      {loading ? (
        <div className="mt-6">
          <LoadingState label="Loading competitor analysis configurations…" />
        </div>
      ) : configs.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            title="No analysis configurations"
            description="Create a configuration to analyse competitors for a target domain."
          />
          <div className="mt-4">
            <CreateConfigForm
              orgId={orgId}
              projectId={projectId}
              onCreated={() => void loadConfigs()}
            />
          </div>
        </div>
      ) : (
        <>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <label
              className="text-xs font-medium text-neutral-600"
              htmlFor="competitor-config-select"
            >
              Configuration
            </label>
            <select
              id="competitor-config-select"
              className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm"
              value={selectedConfigId ?? ''}
              onChange={(e) => setSelectedConfigId(e.target.value || null)}
            >
              {configs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.targetDomain}){c.status === 'paused' ? ' — paused' : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-xs text-neutral-600 hover:bg-neutral-50"
              onClick={() => setRefreshKey((k) => k + 1)}
            >
              Refresh
            </button>
          </div>

          <div className="mt-4 flex flex-wrap gap-1 border-b border-neutral-200" role="tablist">
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`rounded-t-md px-4 py-2 text-sm ${
                  tab === t.key
                    ? 'border-b-2 border-brand-600 font-medium text-brand-700'
                    : 'text-neutral-500 hover:text-neutral-800'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {!selectedConfig ? (
            <div className="mt-6">
              <EmptyState
                title="Select a configuration"
                description="Choose a configuration above."
              />
            </div>
          ) : (
            <div className="mt-6">
              {tab === 'overview' && (
                <OverviewTab orgId={orgId} config={selectedConfig} refreshKey={refreshKey} />
              )}
              {tab === 'discovery' && (
                <DiscoveryTab
                  orgId={orgId}
                  config={selectedConfig}
                  refreshKey={refreshKey}
                  onChanged={() => void loadConfigs()}
                />
              )}
              {tab === 'competitors' && (
                <CompetitorsTab
                  orgId={orgId}
                  config={selectedConfig}
                  refreshKey={refreshKey}
                  onChanged={() => setRefreshKey((k) => k + 1)}
                />
              )}
              {tab === 'gaps' && (
                <KeywordGapTab orgId={orgId} config={selectedConfig} refreshKey={refreshKey} />
              )}
              {tab === 'opportunities' && (
                <OpportunitiesTab orgId={orgId} config={selectedConfig} refreshKey={refreshKey} />
              )}
              {tab === 'runs' && (
                <RunsTab orgId={orgId} config={selectedConfig} refreshKey={refreshKey} />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Configuration creation
// ---------------------------------------------------------------------------

function CreateConfigForm({
  orgId,
  projectId,
  onCreated,
}: {
  orgId: string;
  projectId: string | null;
  onCreated: () => void;
}) {
  const [name, setName] = useState('');
  const [targetDomain, setTargetDomain] = useState('');
  const [locationCode, setLocationCode] = useState('2840');
  const [languageCode, setLanguageCode] = useState('en');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!projectId) {
    return (
      <p className="rounded-md bg-neutral-100 px-4 py-3 text-sm text-neutral-600">
        Select a project first to create a competitor analysis configuration.
      </p>
    );
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiPost('/api/competitor-analysis/configs', {
        orgId,
        projectId,
        name,
        targetDomain,
        locationCode: Number(locationCode),
        languageCode,
      });
      setName('');
      setTargetDomain('');
      onCreated();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not create configuration');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void submit(e)}
      className="max-w-xl space-y-3 rounded-lg border border-neutral-200 bg-white p-4"
    >
      {error && <ErrorState title="Could not create configuration" message={error} />}
      <div>
        <label className="block text-xs font-medium text-neutral-600" htmlFor="ca-name">
          Name
        </label>
        <input
          id="ca-name"
          className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
          maxLength={120}
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-neutral-600" htmlFor="ca-domain">
          Target domain
        </label>
        <input
          id="ca-domain"
          className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
          value={targetDomain}
          onChange={(e) => setTargetDomain(e.target.value)}
          placeholder="example.com"
          required
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-neutral-600" htmlFor="ca-location">
            Location code
          </label>
          <input
            id="ca-location"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={locationCode}
            onChange={(e) => setLocationCode(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-neutral-600" htmlFor="ca-language">
            Language code
          </label>
          <input
            id="ca-language"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={languageCode}
            onChange={(e) => setLanguageCode(e.target.value)}
            required
          />
        </div>
      </div>
      <button
        type="submit"
        disabled={busy}
        className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
      >
        {busy ? 'Creating…' : 'Create configuration'}
      </button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Run launcher helper (POST → poll run)
// ---------------------------------------------------------------------------

function useRunLauncher(
  orgId: string,
  configId: string,
  refreshKey: number,
  path: string,
  body: Record<string, unknown>,
  label: string,
) {
  const [run, setRun] = useState<AnalysisRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await apiPost<{ run: AnalysisRun }>(
        `/api/competitor-analysis/configs/${configId}/${path}?orgId=${encodeURIComponent(orgId)}`,
        body,
      );
      setRun(data.run);
      await poll(data.run.id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : `Could not start ${label}`);
    } finally {
      setBusy(false);
    }
  };

  const poll = async (runId: string) => {
    for (let i = 0; i < 60; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      try {
        const data = await apiFetch<AnalysisRun>(
          `/api/competitor-analysis/runs/${runId}?orgId=${encodeURIComponent(orgId)}`,
        );
        setRun(data);
        if (data.status === 'completed' || data.status === 'failed') return;
      } catch {
        return;
      }
    }
  };

  return { run, busy, error, start, setError };
}

function RunStatus({
  run,
  error,
  busy,
  label,
  onStart,
}: {
  run: AnalysisRun | null;
  error: string | null;
  busy: boolean;
  label: string;
  onStart: () => void;
}) {
  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <div className="flex items-center justify-between gap-4">
        <span className="text-sm font-medium text-neutral-800">{label}</span>
        <button
          type="button"
          onClick={onStart}
          disabled={busy}
          className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {busy ? 'Started — waiting…' : 'Run analysis'}
        </button>
      </div>
      {error && (
        <div className="mt-3">
          <ErrorState title={`Could not run ${label}`} message={error} />
        </div>
      )}
      {run && (
        <div className="mt-3 text-xs text-neutral-600">
          Run {run.id.slice(0, 8)}… — <span className="font-medium">{run.status}</span>
          {run.status === 'failed' && run.errorCode ? ` (${run.errorCode})` : ''}
          {run.status === 'completed' && run.providerCost
            ? ` — provider cost: ${run.providerCost}`
            : ''}
          {run.status === 'completed' && run.completedAt
            ? ` — finished ${formatDate(run.completedAt)}`
            : ''}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Domain comparison
// ---------------------------------------------------------------------------

function OverviewTab({
  orgId,
  config,
  refreshKey,
}: {
  orgId: string;
  config: CompetitorConfig;
  refreshKey: number;
}) {
  const launcher = useRunLauncher(
    orgId,
    config.id,
    refreshKey,
    'domain-comparison',
    { forceRefresh: false },
    'domain comparison',
  );
  const [snapshots, setSnapshots] = useState<DomainSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: DomainSnapshot[] }>(
        `/api/competitor-analysis/configs/${config.id}/overview?orgId=${encodeURIComponent(orgId)}`,
      );
      setSnapshots(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load comparison data');
    } finally {
      setLoading(false);
    }
  }, [orgId, config.id]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) void load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load, refreshKey, launcher.run?.status]);

  return (
    <div className="space-y-4">
      <RunStatus
        run={launcher.run}
        error={launcher.error}
        busy={launcher.busy}
        label="Compare domain metrics (target + monitored competitors)"
        onStart={() => void launcher.start()}
      />
      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState title="Could not load comparison" message={error} />
      ) : snapshots.length === 0 ? (
        <EmptyState
          title="No comparison data yet"
          description="Run a domain comparison to fetch organic metrics for the target and monitored competitors."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs tracking-wide text-neutral-500 uppercase">
              <tr>
                <th className="px-4 py-2">Domain</th>
                <th className="px-4 py-2">Source</th>
                <th className="px-4 py-2">Organic keywords</th>
                <th className="px-4 py-2">Organic traffic estimate</th>
                <th className="px-4 py-2">Paid keywords</th>
                <th className="px-4 py-2">Retrieved</th>
              </tr>
            </thead>
            <tbody>
              {snapshots.map((s) => (
                <tr key={`${s.domain}-${s.retrievedAt}`} className="border-t border-neutral-100">
                  <td className="px-4 py-2 font-medium text-neutral-800">{s.domain}</td>
                  <td className="px-4 py-2">
                    {s.sourceType === 'provider_historical' ? 'provider history' : 'collected'}
                  </td>
                  <td className="px-4 py-2">{metric(s.organicKeywordCount)}</td>
                  <td className="px-4 py-2">{metric(s.organicEstimatedTraffic)}</td>
                  <td className="px-4 py-2">{metric(s.paidKeywordCount)}</td>
                  <td className="px-4 py-2">{formatDate(s.retrievedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Discovery
// ---------------------------------------------------------------------------

function DiscoveryTab({
  orgId,
  config,
  refreshKey,
  onChanged,
}: {
  orgId: string;
  config: CompetitorConfig;
  refreshKey: number;
  onChanged: () => void;
}) {
  const [results, setResults] = useState<DiscoveryResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const runs = await apiFetch<{ items: AnalysisRun[] }>(
        `/api/competitor-analysis/configs/${config.id}/discoveries?orgId=${encodeURIComponent(orgId)}`,
      );
      const latest = runs.items[0];
      if (!latest) {
        setResults([]);
      } else {
        const data = await apiFetch<{ items: DiscoveryResult[] }>(
          `/api/competitor-analysis/discoveries/${latest.id}?orgId=${encodeURIComponent(orgId)}`,
        );
        setResults(data.items);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load discovery results');
    } finally {
      setLoading(false);
    }
  }, [orgId, config.id]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load, refreshKey]);

  const review = async (resultId: string, relevance: 'relevant' | 'irrelevant' | 'ignored') => {
    setReviewing(resultId);
    setError(null);
    try {
      await apiPost(
        `/api/competitor-analysis/configs/${config.id}/discovery-results/${resultId}/review?orgId=${encodeURIComponent(orgId)}`,
        { orgId, relevance },
      );
      await load();
      if (relevance === 'relevant') onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not review result');
    } finally {
      setReviewing(null);
    }
  };

  const launcher = useRunLauncher(orgId, config.id, refreshKey, 'discover', {}, 'discovery');

  return (
    <div className="space-y-4">
      <RunStatus
        run={launcher.run}
        error={launcher.error}
        busy={launcher.busy}
        label="Discover competitors from the target's keyword space"
        onStart={() => void launcher.start()}
      />
      {error && <ErrorState title="Discovery" message={error} />}
      {loading ? (
        <LoadingState />
      ) : results.length === 0 ? (
        <EmptyState
          title="No discovery results"
          description="Run discovery to find domains competing with the target in the same keyword space. Results require your review before they become monitored competitors."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs tracking-wide text-neutral-500 uppercase">
              <tr>
                <th className="px-4 py-2">Domain</th>
                <th className="px-4 py-2">Organic keywords</th>
                <th className="px-4 py-2">Traffic estimate</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Review</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.id} className="border-t border-neutral-100">
                  <td className="px-4 py-2 font-medium text-neutral-800">{r.domain}</td>
                  <td className="px-4 py-2">{metric(r.metrics?.organicKeywordCount ?? null)}</td>
                  <td className="px-4 py-2">
                    {metric(r.metrics?.organicEstimatedTraffic ?? null)}
                  </td>
                  <td className="px-4 py-2">{r.relevanceStatus}</td>
                  <td className="px-4 py-2">
                    {r.relevanceStatus === 'pending' ? (
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={reviewing === r.id}
                          onClick={() => void review(r.id, 'relevant')}
                          className="rounded bg-emerald-600 px-2 py-1 text-xs text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          Add competitor
                        </button>
                        <button
                          type="button"
                          disabled={reviewing === r.id}
                          onClick={() => void review(r.id, 'irrelevant')}
                          className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
                        >
                          Dismiss
                        </button>
                      </div>
                    ) : (
                      <span className="text-xs text-neutral-400">reviewed</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Competitor registry
// ---------------------------------------------------------------------------

function CompetitorsTab({
  orgId,
  config,
  refreshKey,
  onChanged,
}: {
  orgId: string;
  config: CompetitorConfig;
  refreshKey: number;
  onChanged: () => void;
}) {
  const [items, setItems] = useState<CompetitorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [domain, setDomain] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: CompetitorRow[] }>(
        `/api/competitor-analysis/configs/${config.id}/competitors?orgId=${encodeURIComponent(orgId)}`,
      );
      setItems(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load competitors');
    } finally {
      setLoading(false);
    }
  }, [orgId, config.id]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load, refreshKey]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiPost(
        `/api/competitor-analysis/configs/${config.id}/competitors?orgId=${encodeURIComponent(orgId)}`,
        { orgId, domain },
      );
      setDomain('');
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not add competitor');
    } finally {
      setBusy(false);
    }
  };

  const setMonitoring = async (id: string, monitoringStatus: string) => {
    setError(null);
    try {
      await apiPatch(
        `/api/competitor-analysis/competitors/${id}?orgId=${encodeURIComponent(orgId)}`,
        { orgId, monitoringStatus },
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update competitor');
    }
  };

  const remove = async (id: string) => {
    setError(null);
    try {
      await apiDelete(
        `/api/competitor-analysis/competitors/${id}?orgId=${encodeURIComponent(orgId)}`,
      );
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not remove competitor');
    }
  };

  return (
    <div className="space-y-4">
      <form onSubmit={(e) => void add(e)} className="flex max-w-md items-end gap-2">
        <div className="flex-1">
          <label
            className="block text-xs font-medium text-neutral-600"
            htmlFor="ca-competitor-domain"
          >
            Add competitor manually
          </label>
          <input
            id="ca-competitor-domain"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="competitor.com"
            required
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          Add
        </button>
      </form>

      {error && <ErrorState title="Competitors" message={error} />}

      {loading ? (
        <LoadingState />
      ) : items.length === 0 ? (
        <EmptyState
          title="No competitors"
          description="Add competitors manually or run discovery to find them automatically."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs tracking-wide text-neutral-500 uppercase">
              <tr>
                <th className="px-4 py-2">Domain</th>
                <th className="px-4 py-2">Type</th>
                <th className="px-4 py-2">Source</th>
                <th className="px-4 py-2">Monitoring</th>
                <th className="px-4 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((c) => (
                <tr key={c.id} className="border-t border-neutral-100">
                  <td className="px-4 py-2 font-medium text-neutral-800">
                    {c.displayName ?? c.domain}
                  </td>
                  <td className="px-4 py-2">{c.competitorType}</td>
                  <td className="px-4 py-2">{c.discoverySource}</td>
                  <td className="px-4 py-2">{c.monitoringStatus}</td>
                  <td className="px-4 py-2">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void setMonitoring(
                            c.id,
                            c.monitoringStatus === 'monitored' ? 'paused' : 'monitored',
                          )
                        }
                        className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50"
                      >
                        {c.monitoringStatus === 'monitored' ? 'Pause' : 'Monitor'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void remove(c.id)}
                        className="rounded border border-red-200 px-2 py-1 text-xs text-red-600 hover:bg-red-50"
                      >
                        Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Keyword gap
// ---------------------------------------------------------------------------

function KeywordGapTab({
  orgId,
  config,
  refreshKey,
}: {
  orgId: string;
  config: CompetitorConfig;
  refreshKey: number;
}) {
  const launcher = useRunLauncher(
    orgId,
    config.id,
    refreshKey,
    'keyword-gap',
    { collectMissing: true },
    'keyword gap analysis',
  );
  const [gaps, setGaps] = useState<GapRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: GapRow[] }>(
        `/api/competitor-analysis/configs/${config.id}/gaps?orgId=${encodeURIComponent(orgId)}`,
      );
      setGaps(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load gap analysis');
    } finally {
      setLoading(false);
    }
  }, [orgId, config.id]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) void load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load, refreshKey, launcher.run?.status]);

  return (
    <div className="space-y-4">
      <RunStatus
        run={launcher.run}
        error={launcher.error}
        busy={launcher.busy}
        label="Keyword gap analysis (collects missing keyword data, then compares)"
        onStart={() => void launcher.start()}
      />
      {launcher.run?.status === 'completed' && launcher.run.resultSummary ? (
        <div className="rounded-lg border border-neutral-200 bg-white p-4 text-xs text-neutral-600">
          {Object.entries(launcher.run.resultSummary.countsByCategory ?? {})
            .map(([k, v]) => `${k}: ${String(v)}`)
            .join(' · ') || 'No gap rows produced'}
        </div>
      ) : null}
      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState title="Keyword gap" message={error} />
      ) : gaps.length === 0 ? (
        <EmptyState
          title="No gap analysis yet"
          description="Run a keyword gap analysis to find shared, missing and unique keywords between the target and its competitors."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs tracking-wide text-neutral-500 uppercase">
              <tr>
                <th className="px-4 py-2">Keyword</th>
                <th className="px-4 py-2">Category</th>
                <th className="px-4 py-2">Target pos.</th>
                <th className="px-4 py-2">Competitor pos.</th>
                <th className="px-4 py-2">Volume</th>
                <th className="px-4 py-2">Opportunity</th>
              </tr>
            </thead>
            <tbody>
              {gaps.slice(0, 100).map((g, i) => (
                <tr
                  key={`${g.keyword}-${g.competitorDomain}-${i}`}
                  className="border-t border-neutral-100"
                >
                  <td className="px-4 py-2 font-medium text-neutral-800">{g.keyword}</td>
                  <td className="px-4 py-2">{g.keywordCategory}</td>
                  <td className="px-4 py-2">{metric(g.targetPosition)}</td>
                  <td className="px-4 py-2">{metric(g.competitorPosition)}</td>
                  <td className="px-4 py-2">{metric(g.searchVolume)}</td>
                  <td className="px-4 py-2">{metric(g.opportunityScore)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Opportunities
// ---------------------------------------------------------------------------

const OPPORTUNITY_TYPE_LABELS: Record<string, string> = {
  missing_keyword: 'Missing keyword',
  weak_ranking: 'Weak ranking',
  competitor_advantage: 'Competitor advantage',
  shared_improvement: 'Shared improvement',
  high_volume: 'High volume',
  commercial_intent: 'Commercial intent',
  long_tail: 'Long tail',
};

function OpportunitiesTab({
  orgId,
  config,
  refreshKey,
}: {
  orgId: string;
  config: CompetitorConfig;
  refreshKey: number;
}) {
  const [items, setItems] = useState<OpportunityRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: OpportunityRow[] }>(
        `/api/competitor-analysis/configs/${config.id}/opportunities?orgId=${encodeURIComponent(orgId)}`,
      );
      setItems(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load opportunities');
    } finally {
      setLoading(false);
    }
  }, [orgId, config.id]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) void load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load, refreshKey]);

  const update = async (id: string, patch: { status?: string; priority?: number }) => {
    setError(null);
    try {
      await apiPatch(
        `/api/competitor-analysis/opportunities/${id}?orgId=${encodeURIComponent(orgId)}`,
        {
          orgId,
          ...patch,
        },
      );
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update opportunity');
    }
  };

  return (
    <div>
      {error && <ErrorState title="Opportunities" message={error} />}
      {loading ? (
        <LoadingState />
      ) : items.length === 0 ? (
        <EmptyState
          title="No opportunities yet"
          description="Run a keyword gap analysis — opportunities are derived from missing and weakly-ranked keywords."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs tracking-wide text-neutral-500 uppercase">
              <tr>
                <th className="px-4 py-2">Keyword</th>
                <th className="px-4 py-2">Type</th>
                <th className="px-4 py-2">Score</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id} className="border-t border-neutral-100">
                  <td className="px-4 py-2 font-medium text-neutral-800">{o.keyword}</td>
                  <td className="px-4 py-2">
                    {OPPORTUNITY_TYPE_LABELS[o.opportunityType] ?? o.opportunityType}
                  </td>
                  <td className="px-4 py-2">{metric(o.opportunityScore)}</td>
                  <td className="px-4 py-2">{o.status}</td>
                  <td className="px-4 py-2">
                    <div className="flex gap-2">
                      {o.status !== 'saved' && (
                        <button
                          type="button"
                          onClick={() => void update(o.id, { status: 'saved' })}
                          className="rounded bg-emerald-600 px-2 py-1 text-xs text-white hover:bg-emerald-700"
                        >
                          Save
                        </button>
                      )}
                      {o.status !== 'dismissed' && (
                        <button
                          type="button"
                          onClick={() => void update(o.id, { status: 'dismissed' })}
                          className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50"
                        >
                          Dismiss
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Runs
// ---------------------------------------------------------------------------

function RunsTab({
  orgId,
  config,
  refreshKey,
}: {
  orgId: string;
  config: CompetitorConfig;
  refreshKey: number;
}) {
  const [items, setItems] = useState<AnalysisRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: AnalysisRun[] }>(
        `/api/competitor-analysis/configs/${config.id}/runs?orgId=${encodeURIComponent(orgId)}`,
      );
      setItems(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load runs');
    } finally {
      setLoading(false);
    }
  }, [orgId, config.id]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) void load();
    })();
    return () => {
      cancelled = true;
    };
  }, [load, refreshKey]);

  const exportCsv = async (exportType: string) => {
    setError(null);
    try {
      const data = await apiPost<{ export: { id: string } }>(
        `/api/competitor-analysis/configs/${config.id}/exports?orgId=${encodeURIComponent(orgId)}`,
        { orgId, exportType },
      );
      await pollExport(data.export.id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not start export');
    }
  };

  const pollExport = async (exportId: string) => {
    for (let i = 0; i < 30; i++) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      try {
        const record = await apiFetch<{ fileName: string }>(
          `/api/competitor-analysis/exports/${exportId}?orgId=${encodeURIComponent(orgId)}`,
        );
        window.location.assign(
          `/api/competitor-analysis/exports/${exportId}/download?orgId=${encodeURIComponent(orgId)}`,
        );
        void record;
        return;
      } catch {
        return;
      }
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-neutral-200 bg-white p-4">
        <span className="text-sm font-medium text-neutral-800">Export CSV</span>
        <div className="mt-2 flex flex-wrap gap-2">
          {['discovered_competitors', 'domain_comparison', 'keyword_gaps', 'opportunities'].map(
            (t) => (
              <button
                key={t}
                type="button"
                onClick={() => void exportCsv(t)}
                className="rounded border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-50"
              >
                {t.replace(/_/g, ' ')}
              </button>
            ),
          )}
        </div>
      </div>
      {error && <ErrorState title="Runs" message={error} />}
      {loading ? (
        <LoadingState />
      ) : items.length === 0 ? (
        <EmptyState
          title="No runs yet"
          description="Analyses you start appear here with their status and provider cost."
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
          <table className="min-w-full text-sm">
            <thead className="bg-neutral-50 text-left text-xs tracking-wide text-neutral-500 uppercase">
              <tr>
                <th className="px-4 py-2">Type</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Cost</th>
                <th className="px-4 py-2">Created</th>
                <th className="px-4 py-2">Completed</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id} className="border-t border-neutral-100">
                  <td className="px-4 py-2 font-medium text-neutral-800">{r.runType}</td>
                  <td className="px-4 py-2">
                    {r.status}
                    {r.status === 'failed' && r.errorCode ? ` (${r.errorCode})` : ''}
                  </td>
                  <td className="px-4 py-2">{r.providerCost ?? '—'}</td>
                  <td className="px-4 py-2">{formatDate(r.createdAt)}</td>
                  <td className="px-4 py-2">{formatDate(r.completedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

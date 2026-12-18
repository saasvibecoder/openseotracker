import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, apiDelete, apiFetch, apiPatch, apiPost } from '@/lib/api-client';
import { EmptyState, ErrorState, LoadingState } from './states';

/**
 * Backlink analysis interface (Phase 6).
 *
 * Presentational island: renders configuration forms, run controls, and
 * backlink/referring-domain/anchor/competitor/gap/opportunity tables, calling
 * the authenticated backlink API. All figures come from persisted analysis
 * data; unavailable metrics render "—" (never 0).
 */

type Tab =
  | 'overview'
  | 'links'
  | 'referring'
  | 'anchors'
  | 'competitors'
  | 'gaps'
  | 'opportunities'
  | 'alerts'
  | 'history'
  | 'settings';

interface BacklinkConfig {
  id: string;
  name: string;
  targetDomain: string;
  normalizedDomain: string;
  targetType: string;
  frequency: string;
  status: string;
  maxBacklinks: number;
  maxReferringDomains: number;
  maxAnchors: number;
  nextRunAt: number | null;
}

interface BacklinkRun {
  id: string;
  runType: string;
  status: string;
  providerCost: number | null;
  errorMessage: string | null;
  createdAt: number;
}

interface BacklinkSummary {
  backlinks: number | null;
  referringDomains: number | null;
  referringIps: number | null;
  dofollowBacklinks: number | null;
  brokenBacklinks: number | null;
  newBacklinks: number | null;
  lostBacklinks: number | null;
  backlinkSpamScore: number | null;
  observedAt: number;
}

interface BacklinkRow {
  id: string;
  sourceUrl: string;
  sourceDomain: string;
  targetUrl: string;
  anchorText: string | null;
  dofollow: boolean | null;
  backlinkRank: number | null;
  spamScore: number | null;
  isNew: boolean;
  isLost: boolean;
  isBroken: boolean;
  firstSeen: string | null;
  lastSeen: string | null;
}

interface ReferringDomainRow {
  id: string;
  domain: string;
  domainRank: number | null;
  backlinksCount: number | null;
  dofollowCount: number | null;
  nofollowCount: number | null;
  spamScore: number | null;
  firstSeen: string | null;
  lastSeen: string | null;
}

interface AnchorRow {
  id: string;
  anchorText: string;
  anchorCategory: string | null;
  backlinksCount: number | null;
  referringDomainsCount: number | null;
  observedAt: number;
}

interface CompetitorRow {
  id: string;
  domain: string;
  discoverySource: string;
  classification: string;
  status: string;
  summary: Record<string, unknown> | null;
}

interface GapRow {
  id: string;
  referringDomain: string;
  competitorDomain: string | null;
  targetLinkExists: boolean;
  referringDomainRank: number | null;
  backlinkCount: number | null;
  spamScore: number | null;
}

interface OpportunityRow {
  id: string;
  referringDomain: string;
  opportunityType: string;
  opportunityScore: number | null;
  scoreVersion: string;
  priority: string;
  status: string;
  notes: string | null;
  discoveredAt: number;
}

interface AlertRule {
  id: string;
  alertType: string;
  threshold: number;
  enabled: boolean;
}

const OPPORTUNITY_STATUS_STYLES: Record<string, string> = {
  new: 'bg-blue-100 text-blue-800',
  reviewing: 'bg-amber-100 text-amber-800',
  contacted: 'bg-purple-100 text-purple-800',
  acquired: 'bg-green-100 text-green-800',
  rejected: 'bg-red-100 text-red-800',
  archived: 'bg-neutral-100 text-neutral-700',
};

function dash(value: number | string | boolean | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

function formatDate(epochSeconds: number | null): string {
  if (!epochSeconds) return '—';
  return new Date(epochSeconds * 1000).toLocaleString();
}

export default function Backlinks({
  orgId,
  projectId,
}: {
  orgId: string;
  projectId: string | null;
}) {
  const [tab, setTab] = useState<Tab>('overview');
  const [configs, setConfigs] = useState<BacklinkConfig[]>([]);
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(null);
  const [runs, setRuns] = useState<BacklinkRun[]>([]);
  const [latest, setLatest] = useState<BacklinkSummary | null>(null);
  const [previous, setPrevious] = useState<BacklinkSummary | null>(null);
  const [links, setLinks] = useState<BacklinkRow[]>([]);
  const [linkFilter, setLinkFilter] = useState('');
  const [referring, setReferring] = useState<ReferringDomainRow[]>([]);
  const [anchors, setAnchors] = useState<AnchorRow[]>([]);
  const [competitors, setCompetitors] = useState<CompetitorRow[]>([]);
  const [gaps, setGaps] = useState<GapRow[]>([]);
  const [opportunities, setOpportunities] = useState<OpportunityRow[]>([]);
  const [alertRules, setAlertRules] = useState<AlertRule[]>([]);
  const [snapshots, setSnapshots] = useState<BacklinkSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    name: '',
    target: '',
    targetType: 'domain',
    frequency: 'manual',
    maxBacklinks: '200',
    maxReferringDomains: '100',
  });
  const [competitorForm, setCompetitorForm] = useState({
    domain: '',
    classification: 'monitoring',
  });
  const [alertForm, setAlertForm] = useState({ alertType: 'backlink_loss', threshold: '3' });

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ items: BacklinkConfig[] }>(
        `/api/backlinks/configs?orgId=${encodeURIComponent(orgId)}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`,
      );
      setConfigs(data.items);
      if (data.items.length > 0 && !selectedConfigId) setSelectedConfigId(data.items[0]!.id);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Failed to load backlink configurations',
      );
    } finally {
      setLoading(false);
    }
  }, [orgId, projectId, selectedConfigId]);

  const loadRuns = useCallback(
    async (configId: string) => {
      try {
        const data = await apiFetch<{ items: BacklinkRun[] }>(
          `/api/backlinks/configs/${encodeURIComponent(configId)}/runs?orgId=${encodeURIComponent(orgId)}`,
        );
        setRuns(data.items);
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to load analysis runs');
      }
    },
    [orgId],
  );

  const loadOverview = useCallback(
    async (configId: string) => {
      try {
        const data = await apiFetch<{
          latest: BacklinkSummary | null;
          previous: BacklinkSummary | null;
        }>(
          `/api/backlinks/configs/${encodeURIComponent(configId)}/overview?orgId=${encodeURIComponent(orgId)}`,
        );
        setLatest(data.latest);
        setPrevious(data.previous);
      } catch {
        setLatest(null);
        setPrevious(null);
      }
    },
    [orgId],
  );

  const loadTabData = useCallback(async () => {
    if (!selectedConfigId) return;
    setError(null);
    const base = `/api/backlinks/configs/${encodeURIComponent(selectedConfigId)}`;
    const qs = `orgId=${encodeURIComponent(orgId)}`;
    try {
      if (tab === 'links') {
        const filter =
          linkFilter === 'new' || linkFilter === 'lost' || linkFilter === 'broken'
            ? `&status=${linkFilter}`
            : '';
        const data = await apiFetch<{ items: BacklinkRow[]; total: number }>(
          `${base}/links?${qs}&limit=100${filter}`,
        );
        setLinks(data.items);
      } else if (tab === 'referring') {
        const data = await apiFetch<{ items: ReferringDomainRow[]; total: number }>(
          `${base}/referring-domains?${qs}&limit=100`,
        );
        setReferring(data.items);
      } else if (tab === 'anchors') {
        const data = await apiFetch<{ items: AnchorRow[] }>(`${base}/anchors?${qs}`);
        setAnchors(data.items);
      } else if (tab === 'competitors') {
        const data = await apiFetch<{ items: CompetitorRow[] }>(`${base}/competitors?${qs}`);
        setCompetitors(data.items);
      } else if (tab === 'gaps') {
        const data = await apiFetch<{ items: GapRow[]; total: number }>(
          `${base}/gaps?${qs}&limit=100`,
        );
        setGaps(data.items);
      } else if (tab === 'opportunities') {
        const data = await apiFetch<{ items: OpportunityRow[]; total: number }>(
          `${base}/opportunities?${qs}&limit=100`,
        );
        setOpportunities(data.items);
      } else if (tab === 'alerts') {
        const rules = await apiFetch<{ items: AlertRule[] }>(`${base}/alerts?${qs}`);
        setAlertRules(rules.items);
      } else if (tab === 'history') {
        const data = await apiFetch<{ snapshots: BacklinkSummary[] }>(`${base}/history?${qs}`);
        setSnapshots(data.snapshots);
      } else if (tab === 'overview') {
        await loadOverview(selectedConfigId);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load backlink data');
    }
  }, [selectedConfigId, orgId, tab, linkFilter, loadOverview]);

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

  useEffect(() => {
    if (!selectedConfigId) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await loadRuns(selectedConfigId);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedConfigId, loadRuns]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await loadTabData();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadTabData]);

  const createConfig = async (): Promise<void> => {
    if (!projectId) {
      setError('Select a project first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiPost('/api/backlinks/configs', {
        orgId,
        projectId,
        name: form.name,
        target: form.target,
        targetType: form.targetType,
        frequency: form.frequency,
        maxBacklinks: Number(form.maxBacklinks) || 200,
        maxReferringDomains: Number(form.maxReferringDomains) || 100,
      });
      setForm({ ...form, name: '', target: '' });
      await loadConfigs();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create configuration');
    } finally {
      setBusy(false);
    }
  };

  const startAnalysis = async (configId: string, runType: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await apiPost(`/api/backlinks/configs/${encodeURIComponent(configId)}/analyze`, {
        orgId,
        runType,
      });
      await loadRuns(configId);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to start analysis');
    } finally {
      setBusy(false);
    }
  };

  const deleteConfig = async (configId: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await apiDelete(
        `/api/backlinks/configs/${encodeURIComponent(configId)}?orgId=${encodeURIComponent(orgId)}`,
      );
      setSelectedConfigId(null);
      await loadConfigs();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to delete configuration');
    } finally {
      setBusy(false);
    }
  };

  const addCompetitor = async (): Promise<void> => {
    if (!selectedConfigId) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost(`/api/backlinks/configs/${encodeURIComponent(selectedConfigId)}/competitors`, {
        orgId,
        domain: competitorForm.domain,
        classification: competitorForm.classification,
      });
      setCompetitorForm({ ...competitorForm, domain: '' });
      await loadTabData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to add competitor');
    } finally {
      setBusy(false);
    }
  };

  const deleteCompetitor = async (competitorId: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await apiDelete(
        `/api/backlinks/competitors/${encodeURIComponent(competitorId)}?orgId=${encodeURIComponent(orgId)}`,
      );
      await loadTabData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to delete competitor');
    } finally {
      setBusy(false);
    }
  };

  const updateOpportunity = async (opportunityId: string, status: string): Promise<void> => {
    setError(null);
    try {
      await apiPatch(`/api/backlinks/opportunities/${encodeURIComponent(opportunityId)}`, {
        orgId,
        status,
      });
      await loadTabData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update opportunity');
    }
  };

  const createAlertRule = async (): Promise<void> => {
    if (!selectedConfigId) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost('/api/backlinks/alerts', {
        orgId,
        configId: selectedConfigId,
        alertType: alertForm.alertType,
        threshold: Number(alertForm.threshold) || 3,
      });
      await loadTabData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to create alert rule');
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async (exportKind: string): Promise<void> => {
    if (!selectedConfigId) return;
    setBusy(true);
    setError(null);
    try {
      const record = await apiPost<{ id: string; fileName: string }>('/api/backlinks/exports', {
        orgId,
        configId: selectedConfigId,
        exportKind,
      });
      const anchor = document.createElement('a');
      anchor.href = `/api/backlinks/exports/${encodeURIComponent(record.id)}?orgId=${encodeURIComponent(orgId)}`;
      anchor.rel = 'noopener';
      anchor.click();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to generate export');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingState label="Loading backlink configurations…" />;

  return (
    <div className="space-y-6">
      {error && <ErrorState message={error} onRetry={() => setError(null)} />}

      <div className="flex flex-wrap gap-2" role="tablist">
        {(
          [
            'overview',
            'links',
            'referring',
            'anchors',
            'competitors',
            'gaps',
            'opportunities',
            'alerts',
            'history',
            'settings',
          ] as Tab[]
        ).map((t) => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium ${
              tab === t
                ? 'bg-neutral-900 text-white'
                : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
            }`}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-neutral-900">Configurations</h2>
            {configs.length === 0 ? (
              <EmptyState
                title="No backlink configurations yet"
                description="Create one in Settings to get started."
              />
            ) : (
              <ul className="mt-3 divide-y divide-neutral-100">
                {configs.map((config) => (
                  <li
                    key={config.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <div>
                      <button
                        className={`text-sm font-medium ${selectedConfigId === config.id ? 'text-neutral-900 underline' : 'text-blue-700 hover:underline'}`}
                        onClick={() => setSelectedConfigId(config.id)}
                      >
                        {config.name}
                      </button>
                      <p className="text-xs text-neutral-500">
                        {config.targetDomain} · {config.targetType} · {config.frequency} ·{' '}
                        {config.status}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        disabled={busy || config.status !== 'active'}
                        onClick={() => void startAnalysis(config.id, 'full_backlink_analysis')}
                        className="rounded-md bg-neutral-900 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        Run full analysis
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => void startAnalysis(config.id, 'summary')}
                        className="rounded-md border border-neutral-300 px-3 py-1 text-xs text-neutral-700 disabled:opacity-50"
                      >
                        Summary
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => void startAnalysis(config.id, 'backlink_gap')}
                        className="rounded-md border border-neutral-300 px-3 py-1 text-xs text-neutral-700 disabled:opacity-50"
                      >
                        Gap analysis
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => void deleteConfig(config.id)}
                        className="rounded-md border border-neutral-300 px-3 py-1 text-xs text-neutral-700 disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: 'Backlinks', value: latest?.backlinks ?? null },
              { label: 'Referring domains', value: latest?.referringDomains ?? null },
              { label: 'Dofollow', value: latest?.dofollowBacklinks ?? null },
              { label: 'Avg spam score', value: latest?.backlinkSpamScore ?? null },
            ].map((card) => (
              <div key={card.label} className="rounded-lg border border-neutral-200 bg-white p-3">
                <p className="text-xs text-neutral-500">{card.label}</p>
                <p className="mt-1 text-xl font-semibold text-neutral-900">{dash(card.value)}</p>
                {previous && card.value !== null && (
                  <Delta
                    current={
                      card.label === 'Backlinks'
                        ? previous.backlinks
                        : card.label === 'Referring domains'
                          ? previous.referringDomains
                          : card.label === 'Dofollow'
                            ? previous.dofollowBacklinks
                            : previous.backlinkSpamScore
                    }
                    current2={card.value}
                  />
                )}
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-neutral-900">Analysis runs</h2>
            {runs.length === 0 ? (
              <EmptyState title="No runs yet" description="Start an analysis above." />
            ) : (
              <table className="mt-3 w-full text-left text-xs">
                <thead className="text-neutral-500">
                  <tr>
                    <th className="py-1">Created</th>
                    <th className="py-1">Type</th>
                    <th className="py-1">Status</th>
                    <th className="py-1">Provider cost</th>
                    <th className="py-1">Error</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {runs.map((run) => (
                    <tr key={run.id}>
                      <td className="py-1.5">{formatDate(run.createdAt)}</td>
                      <td className="py-1.5">{run.runType}</td>
                      <td className="py-1.5">{run.status}</td>
                      <td className="py-1.5">{dash(run.providerCost)}</td>
                      <td className="py-1.5">{dash(run.errorMessage)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-neutral-900">CSV exports</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {(
                ['backlinks', 'referring_domains', 'anchors', 'gaps', 'opportunities'] as const
              ).map((kind) => (
                <button
                  key={kind}
                  disabled={busy || !selectedConfigId}
                  onClick={() => void exportCsv(kind)}
                  className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 disabled:opacity-50"
                >
                  Export {kind}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'links' && (
        <div className="space-y-3">
          <select
            aria-label="Filter by status"
            className="rounded-md border border-neutral-300 px-3 py-1.5 text-sm"
            value={linkFilter}
            onChange={(e) => setLinkFilter(e.target.value)}
          >
            <option value="">All</option>
            <option value="new">New</option>
            <option value="lost">Lost</option>
            <option value="broken">Broken</option>
          </select>
          <DataTable
            empty={links.length === 0}
            emptyMessage="No backlinks recorded yet. Run an analysis first."
            columns={['Source', 'Target', 'Anchor', 'Follow', 'Rank', 'Spam', 'Status']}
            rows={links.map((link) => [
              <span key="s" className="block max-w-xs truncate" title={link.sourceUrl}>
                {link.sourceUrl}
              </span>,
              <span key="t" className="block max-w-[12rem] truncate" title={link.targetUrl}>
                {link.targetUrl}
              </span>,
              <span key="a" className="block max-w-[10rem] truncate">
                {dash(link.anchorText)}
              </span>,
              link.dofollow === null ? '—' : link.dofollow ? 'dofollow' : 'nofollow',
              dash(link.backlinkRank),
              dash(link.spamScore),
              link.isNew ? 'new' : link.isLost ? 'lost' : link.isBroken ? 'broken' : 'live',
            ])}
          />
        </div>
      )}

      {tab === 'referring' && (
        <DataTable
          empty={referring.length === 0}
          emptyMessage="No referring domains recorded yet."
          columns={['Domain', 'Rank', 'Backlinks', 'Dofollow', 'Nofollow', 'Spam', 'Last seen']}
          rows={referring.map((row) => [
            row.domain,
            dash(row.domainRank),
            dash(row.backlinksCount),
            dash(row.dofollowCount),
            dash(row.nofollowCount),
            dash(row.spamScore),
            dash(row.lastSeen),
          ])}
        />
      )}

      {tab === 'anchors' && (
        <DataTable
          empty={anchors.length === 0}
          emptyMessage="No anchor texts recorded yet."
          columns={['Anchor', 'Category', 'Backlinks', 'Referring domains']}
          rows={anchors.map((row) => [
            <span key="a" className="block max-w-[16rem] truncate" title={row.anchorText}>
              {row.anchorText}
            </span>,
            dash(row.anchorCategory),
            dash(row.backlinksCount),
            dash(row.referringDomainsCount),
          ])}
        />
      )}

      {tab === 'competitors' && (
        <div className="space-y-3">
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-neutral-900">Add competitor</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              <input
                aria-label="Competitor domain"
                className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
                placeholder="competitor.com"
                value={competitorForm.domain}
                onChange={(e) => setCompetitorForm({ ...competitorForm, domain: e.target.value })}
              />
              <select
                aria-label="Classification"
                className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
                value={competitorForm.classification}
                onChange={(e) =>
                  setCompetitorForm({ ...competitorForm, classification: e.target.value })
                }
              >
                <option value="direct">Direct</option>
                <option value="intersecting">Intersecting</option>
                <option value="monitoring">Monitoring</option>
              </select>
              <button
                disabled={busy || !competitorForm.domain || !selectedConfigId}
                onClick={() => void addCompetitor()}
                className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                Add
              </button>
            </div>
          </div>
          <DataTable
            empty={competitors.length === 0}
            emptyMessage="No competitors registered."
            columns={['Domain', 'Source', 'Classification', 'Status', 'Actions']}
            rows={competitors.map((competitor) => [
              competitor.domain,
              competitor.discoverySource,
              competitor.classification,
              competitor.status,
              <button
                key="d"
                className="text-xs text-red-700 hover:underline"
                onClick={() => void deleteCompetitor(competitor.id)}
              >
                Remove
              </button>,
            ])}
          />
        </div>
      )}

      {tab === 'gaps' && (
        <DataTable
          empty={gaps.length === 0}
          emptyMessage="No gap data yet. Register competitors and run a gap analysis."
          columns={[
            'Referring domain',
            'Competitor',
            'Target linked?',
            'Rank',
            'Backlinks',
            'Spam',
          ]}
          rows={gaps.map((gap) => [
            gap.referringDomain,
            dash(gap.competitorDomain),
            gap.targetLinkExists ? 'yes' : 'no',
            dash(gap.referringDomainRank),
            dash(gap.backlinkCount),
            dash(gap.spamScore),
          ])}
        />
      )}

      {tab === 'opportunities' && (
        <div className="space-y-3">
          {opportunities.length === 0 ? (
            <EmptyState
              title="No opportunities yet"
              description="Opportunities are derived from gap analysis with a transparent scoring model."
            />
          ) : (
            opportunities.map((opportunity) => (
              <div
                key={opportunity.id}
                className="rounded-lg border border-neutral-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-neutral-900">
                    {opportunity.referringDomain}
                  </span>
                  <span className="text-xs text-neutral-500">{opportunity.opportunityType}</span>
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-medium ${OPPORTUNITY_STATUS_STYLES[opportunity.status] ?? 'bg-neutral-100 text-neutral-700'}`}
                  >
                    {opportunity.status}
                  </span>
                  <span className="ml-auto text-xs text-neutral-500">
                    score {dash(opportunity.opportunityScore)} ({opportunity.scoreVersion}) ·{' '}
                    {opportunity.priority}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {['reviewing', 'contacted', 'acquired', 'rejected', 'archived'].map((s) => (
                    <button
                      key={s}
                      className="text-xs text-blue-700 hover:underline"
                      onClick={() => void updateOpportunity(opportunity.id, s)}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'alerts' && (
        <div className="space-y-3">
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-neutral-900">New alert rule</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              <select
                aria-label="Alert type"
                className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
                value={alertForm.alertType}
                onChange={(e) => setAlertForm({ ...alertForm, alertType: e.target.value })}
              >
                {[
                  'backlink_loss',
                  'backlink_gain',
                  'referring_domain_loss',
                  'new_referring_domain',
                  'dofollow_loss',
                  'competitor_growth',
                  'spam_score_increase',
                  'broken_backlink',
                ].map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <input
                aria-label="Threshold"
                type="number"
                min="1"
                className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
                value={alertForm.threshold}
                onChange={(e) => setAlertForm({ ...alertForm, threshold: e.target.value })}
              />
              <button
                disabled={busy || !selectedConfigId}
                onClick={() => void createAlertRule()}
                className="rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                Create rule
              </button>
            </div>
          </div>
          <DataTable
            empty={alertRules.length === 0}
            emptyMessage="No alert rules configured."
            columns={['Type', 'Threshold', 'Enabled']}
            rows={alertRules.map((rule) => [
              rule.alertType,
              rule.threshold,
              rule.enabled ? 'yes' : 'no',
            ])}
          />
        </div>
      )}

      {tab === 'history' && (
        <DataTable
          empty={snapshots.length === 0}
          emptyMessage="No snapshot history yet. Run analyses over time to build history."
          columns={['Observed', 'Backlinks', 'Referring domains', 'New', 'Lost', 'Spam score']}
          rows={snapshots.map((snapshot) => [
            formatDate(snapshot.observedAt),
            dash(snapshot.backlinks),
            dash(snapshot.referringDomains),
            dash(snapshot.newBacklinks),
            dash(snapshot.lostBacklinks),
            dash(snapshot.backlinkSpamScore),
          ])}
        />
      )}

      {tab === 'settings' && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-neutral-900">New backlink configuration</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <input
              aria-label="Configuration name"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              placeholder="Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <input
              aria-label="Target"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              placeholder="example.com or https://example.com/page"
              value={form.target}
              onChange={(e) => setForm({ ...form, target: e.target.value })}
            />
            <select
              aria-label="Target type"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={form.targetType}
              onChange={(e) => setForm({ ...form, targetType: e.target.value })}
            >
              <option value="domain">Domain</option>
              <option value="subdomain">Subdomain</option>
              <option value="page">Page</option>
            </select>
            <select
              aria-label="Frequency"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={form.frequency}
              onChange={(e) => setForm({ ...form, frequency: e.target.value })}
            >
              <option value="manual">Manual</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
            <input
              aria-label="Max backlinks"
              type="number"
              min="1"
              max="1000"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={form.maxBacklinks}
              onChange={(e) => setForm({ ...form, maxBacklinks: e.target.value })}
            />
            <input
              aria-label="Max referring domains"
              type="number"
              min="1"
              max="1000"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={form.maxReferringDomains}
              onChange={(e) => setForm({ ...form, maxReferringDomains: e.target.value })}
            />
          </div>
          <button
            disabled={busy || !form.name || !form.target}
            onClick={() => void createConfig()}
            className="mt-4 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            Create configuration
          </button>
        </div>
      )}
    </div>
  );
}

function Delta({ current, current2 }: { current: number | null | undefined; current2: number }) {
  if (current === null || current === undefined) return null;
  const delta = current2 - current;
  if (delta === 0) return <p className="mt-0.5 text-xs text-neutral-400">no change</p>;
  return (
    <p className={`mt-0.5 text-xs ${delta > 0 ? 'text-green-700' : 'text-red-700'}`}>
      {delta > 0 ? '+' : ''}
      {delta.toLocaleString()} vs previous
    </p>
  );
}

function DataTable({
  empty,
  emptyMessage,
  columns,
  rows,
}: {
  empty: boolean;
  emptyMessage: string;
  columns: string[];
  rows: React.ReactNode[][];
}) {
  if (empty) return <EmptyState title={emptyMessage} />;
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
      <table className="w-full text-left text-xs">
        <thead className="border-b border-neutral-200 text-neutral-500">
          <tr>
            {columns.map((c) => (
              <th key={c} className="px-3 py-2 font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j} className="px-3 py-2 text-neutral-700">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

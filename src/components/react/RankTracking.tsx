import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiClientError, apiDelete, apiFetch, apiPatch, apiPost } from '@/lib/api-client';
import { EmptyState, ErrorState, LoadingState } from './states';
import { LANGUAGES, LOCATIONS, languageName } from '@/lib/geo';

/**
 * Rank tracking interface (Phase 3).
 *
 * Presentational island: renders forms/tables and calls the authenticated
 * rank-tracking API. No provider credentials, no business logic, no direct DB
 * access — the server resolves organization, project, and permissions on
 * every request. Unavailable metrics show "—"; zero is a real value.
 */

type Tab = 'overview' | 'keywords' | 'competitors' | 'alerts' | 'settings';

interface RankConfig {
  id: string;
  name: string;
  targetDomain: string;
  locationCode: number;
  locationName: string;
  languageCode: string;
  deviceType: string;
  frequency: string;
  observationDepth: number;
  status: string;
  nextRunAt: number | null;
}

interface KeywordRow {
  keyword: {
    id: string;
    keyword: string;
    status: string;
    tags: string[];
    sourceResearchId: string | null;
    createdAt: number;
  };
  current: {
    found: boolean;
    position: number | null;
    rankingUrl: string | null;
    observedAt: number;
    status: string;
  } | null;
  previousPosition: number | null;
  change: number | null;
}

interface Overview {
  totalKeywords: number;
  activeKeywords: number;
  keywordsWithPosition: number;
  averagePosition: number | null;
  top3: number;
  top10: number;
  top20: number;
  gains: { keywordId: string; keyword: string; change: number; currentPosition: number | null }[];
  losses: { keywordId: string; keyword: string; change: number; currentPosition: number | null }[];
  notFound: string[];
  distribution: { top3: number; top10: number; top20: number; beyond: number; notFound: number };
  lastCheckedAt: number | null;
  bestPosition: number | null;
  worstPosition: number | null;
  firstRecordedPosition: number | null;
}

interface CompetitorRow {
  competitor: { id: string; domain: string; displayName: string | null };
  competitorPosition: number | null;
  targetPosition: number | null;
  sharedKeywords: number;
  outranksTarget: number;
  targetWins: number;
}

interface AlertRule {
  id: string;
  alertType: string;
  threshold: number | null;
  enabled: number;
}

interface AlertEvent {
  id: string;
  eventType: string;
  message: string;
  previousPosition: number | null;
  currentPosition: number | null;
  acknowledged: number;
  createdAt: number;
}

function metric(value: number | null, suffix = ''): string {
  return value === null ? '—' : `${value}${suffix}`;
}

function formatDate(seconds: number | null): string {
  if (seconds === null) return '—';
  return new Date(seconds * 1000).toLocaleString();
}

function changeLabel(change: number | null): string {
  if (change === null) return '—';
  if (change > 0) return `▲ ${change}`;
  if (change < 0) return `▼ ${Math.abs(change)}`;
  return '=';
}

export interface RankTrackingProps {
  orgId: string;
  projectId: string | null;
}

export default function RankTracking({ orgId, projectId }: RankTrackingProps) {
  const [tab, setTab] = useState<Tab>('overview');
  const [configs, setConfigs] = useState<RankConfig[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(null);

  const selectedConfig = configs.find((c) => c.id === selectedConfigId) ?? null;

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: RankConfig[] }>(
        `/api/rank-tracking/configs?orgId=${encodeURIComponent(orgId)}`,
      );
      setConfigs(data.items);
      setSelectedConfigId((prev) =>
        prev && data.items.some((c) => c.id === prev) ? prev : (data.items[0]?.id ?? null),
      );
      setError(null);
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Could not load tracking configurations',
      );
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

  const tabs: { key: Tab; label: string; needsConfig: boolean }[] = [
    { key: 'overview', label: 'Overview', needsConfig: true },
    { key: 'keywords', label: 'Keywords', needsConfig: true },
    { key: 'competitors', label: 'Competitors', needsConfig: true },
    { key: 'alerts', label: 'Alerts', needsConfig: true },
    { key: 'settings', label: 'Settings', needsConfig: false },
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
          <LoadingState label="Loading tracking configurations…" />
        </div>
      ) : configs.length === 0 ? (
        <div className="mt-6">
          <EmptyState
            title="No tracking configurations"
            description="Create a configuration to start tracking keyword rankings for a domain."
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
            <label className="text-xs font-medium text-neutral-600" htmlFor="rank-config-select">
              Configuration
            </label>
            <select
              id="rank-config-select"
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
          </div>

          <div className="mt-4 flex gap-1 border-b border-neutral-200" role="tablist">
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

          {tab !== 'settings' && !selectedConfig ? (
            <div className="mt-6">
              <EmptyState
                title="Select a configuration"
                description="Choose a tracking configuration above."
              />
            </div>
          ) : (
            <div className="mt-6">
              {tab === 'overview' && selectedConfig && (
                <OverviewTab orgId={orgId} config={selectedConfig} />
              )}
              {tab === 'keywords' && selectedConfig && (
                <KeywordsTab
                  orgId={orgId}
                  config={selectedConfig}
                  onChanged={() => void loadConfigs()}
                />
              )}
              {tab === 'competitors' && selectedConfig && (
                <CompetitorsTab orgId={orgId} config={selectedConfig} />
              )}
              {tab === 'alerts' && selectedConfig && (
                <AlertsTab orgId={orgId} config={selectedConfig} />
              )}
              {tab === 'settings' && (
                <SettingsTab
                  orgId={orgId}
                  projectId={projectId}
                  configs={configs}
                  onChanged={() => void loadConfigs()}
                  onError={setError}
                />
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

function OverviewTab({ orgId, config }: { orgId: string; config: RankConfig }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      try {
        const data = await apiFetch<Overview>(
          `/api/rank-tracking/configs/${config.id}/overview?orgId=${encodeURIComponent(orgId)}`,
        );
        if (!cancelled) {
          setOverview(data);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof ApiClientError ? err.message : 'Could not load overview');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [orgId, config.id]);

  if (loading) return <LoadingState />;
  if (error) return <ErrorState title="Could not load overview" message={error} />;
  if (!overview) return <EmptyState title="No data" description="Run a rank check first." />;

  return (
    <div>
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label="Tracked keywords" value={String(overview.totalKeywords)} />
        <StatCard
          label="Average position"
          value={overview.averagePosition === null ? '—' : overview.averagePosition.toFixed(1)}
        />
        <StatCard label="In top 10" value={`${overview.top10} / ${overview.totalKeywords}`} />
        <StatCard label="Last checked" value={formatDate(overview.lastCheckedAt)} small />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-4">
        <StatCard label="Top 3" value={String(overview.distribution.top3)} />
        <StatCard label="Top 20" value={String(overview.distribution.top20)} />
        <StatCard label="Beyond 20" value={String(overview.distribution.beyond)} />
        <StatCard label="Not found" value={String(overview.distribution.notFound)} />
      </div>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <MovementList
          title="Gains"
          rows={overview.gains.map((g) => ({
            keyword: g.keyword,
            detail: `${changeLabel(g.change)} → now ${metric(g.currentPosition)}`,
            positive: true,
          }))}
          emptyMessage="No position gains in the latest check."
        />
        <MovementList
          title="Losses"
          rows={overview.losses.map((l) => ({
            keyword: l.keyword,
            detail: `${changeLabel(l.change)} → now ${metric(l.currentPosition)}`,
            positive: false,
          }))}
          emptyMessage="No position losses in the latest check."
        />
      </div>

      {overview.notFound.length > 0 && (
        <div className="mt-6 rounded-xl border border-neutral-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-neutral-900">
            Not found in top {config.observationDepth}
          </h3>
          <p className="mt-2 text-xs text-neutral-600">{overview.notFound.join(', ')}</p>
          <p className="mt-2 text-xs text-neutral-400">
            Average position covers only keywords with a detected position.
          </p>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, small }: { label: string; value: string; small?: boolean }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <p className="text-xs text-neutral-500 uppercase">{label}</p>
      <p className={`mt-1 font-semibold text-neutral-900 ${small ? 'text-sm' : 'text-xl'}`}>
        {value}
      </p>
    </div>
  );
}

function MovementList({
  title,
  rows,
  emptyMessage,
}: {
  title: string;
  rows: { keyword: string; detail: string; positive: boolean }[];
  emptyMessage: string;
}) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <h3 className="text-sm font-semibold text-neutral-900">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-2 text-xs text-neutral-500">{emptyMessage}</p>
      ) : (
        <ul className="mt-2 space-y-1 text-sm">
          {rows.map((r) => (
            <li key={r.keyword} className="flex items-center justify-between gap-2">
              <span className="truncate text-neutral-800">{r.keyword}</span>
              <span className={r.positive ? 'text-green-700' : 'text-red-700'}>{r.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Keywords
// ---------------------------------------------------------------------------

const ALERT_EVENT_TYPES = [
  'position_gained',
  'position_lost',
  'entered_top_3',
  'entered_top_10',
  'dropped_out_top_10',
  'domain_not_found',
  'competitor_overtook',
] as const;

function KeywordsTab({
  orgId,
  config,
  onChanged,
}: {
  orgId: string;
  config: RankConfig;
  onChanged: () => void;
}) {
  const [rows, setRows] = useState<KeywordRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checkStatus, setCheckStatus] = useState<Record<string, string>>({});

  const [filterText, setFilterText] = useState('');
  const [sortKey, setSortKey] = useState<'keyword' | 'position' | 'change'>('position');
  const [sortAsc, setSortAsc] = useState(true);
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  const [newKeywords, setNewKeywords] = useState('');
  const [addStatus, setAddStatus] = useState<string | null>(null);
  const [researchId, setResearchId] = useState('');
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: KeywordRow[] }>(
        `/api/rank-tracking/configs/${config.id}/keywords?orgId=${encodeURIComponent(orgId)}`,
      );
      setRows(data.items);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load tracked keywords');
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
  }, [load]);

  async function addKeywords() {
    setAddStatus(null);
    setError(null);
    const keywords = newKeywords
      .split('\n')
      .map((k) => k.trim())
      .filter(Boolean);
    if (keywords.length === 0) {
      setAddStatus('Enter at least one keyword (one per line).');
      return;
    }
    try {
      const result = await apiPost<{ inserted: number; skipped: number }>(
        `/api/rank-tracking/configs/${config.id}/keywords`,
        { orgId, keywords },
      );
      setAddStatus(`Added ${result.inserted} keyword(s), ${result.skipped} duplicate(s) skipped.`);
      setNewKeywords('');
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not add keywords');
    }
  }

  async function importFromResearch() {
    setImportStatus(null);
    setError(null);
    if (!researchId.trim()) {
      setImportStatus('Enter a research session ID from keyword research history.');
      return;
    }
    try {
      const result = await apiPost<{ inserted: number; skipped: number }>(
        `/api/rank-tracking/configs/${config.id}/keywords/import`,
        { orgId, researchId: researchId.trim(), limit: 100 },
      );
      setImportStatus(
        `Imported ${result.inserted} keyword(s), ${result.skipped} duplicate(s) skipped.`,
      );
      setResearchId('');
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Import failed');
    }
  }

  async function runCheck(keywordId: string) {
    setCheckStatus((prev) => ({ ...prev, [keywordId]: 'checking' }));
    setError(null);
    try {
      const outcome = await apiPost<{
        found: boolean;
        position: number | null;
        alertsCreated: number;
      }>(`/api/rank-tracking/configs/${config.id}/check`, { orgId, keywordId });
      setCheckStatus((prev) => ({
        ...prev,
        [keywordId]: outcome.found ? `#${outcome.position}` : 'not found',
      }));
      await load();
    } catch (err) {
      setCheckStatus((prev) => ({ ...prev, [keywordId]: 'failed' }));
      setError(err instanceof ApiClientError ? err.message : 'Rank check failed');
    }
  }

  async function toggleKeyword(keywordId: string, current: string) {
    setError(null);
    try {
      await apiPatch(`/api/rank-tracking/keywords/${keywordId}`, {
        orgId,
        status: current === 'active' ? 'paused' : 'active',
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update keyword');
    }
  }

  async function removeKeyword(keywordId: string) {
    setError(null);
    try {
      await apiDelete(
        `/api/rank-tracking/keywords/${keywordId}?orgId=${encodeURIComponent(orgId)}`,
      );
      await load();
      onChanged();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not remove keyword');
    }
  }

  const visibleRows = useMemo(() => {
    const text = filterText.trim().toLowerCase();
    const filtered = text
      ? rows.filter((r) => r.keyword.keyword.toLowerCase().includes(text))
      : rows;
    const dir = sortAsc ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sortKey === 'keyword') return a.keyword.keyword.localeCompare(b.keyword.keyword) * dir;
      if (sortKey === 'change') return ((a.change ?? -999) - (b.change ?? -999)) * dir;
      const ap = a.current?.found && a.current.position !== null ? a.current.position : 9999;
      const bp = b.current?.found && b.current.position !== null ? b.current.position : 9999;
      return (ap - bp) * dir;
    });
  }, [rows, filterText, sortKey, sortAsc]);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / PAGE_SIZE));
  const pageRows = visibleRows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div>
      {error && (
        <div className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {error}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-neutral-900">Add keywords</h3>
          <textarea
            aria-label="Keywords to track, one per line"
            className="mt-2 h-24 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={newKeywords}
            onChange={(e) => setNewKeywords(e.target.value)}
            placeholder={'best running shoes\nrunning shoes sale'}
          />
          <button
            type="button"
            onClick={() => void addKeywords()}
            className="mt-2 rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
          >
            Add
          </button>
          {addStatus && <p className="mt-2 text-xs text-neutral-600">{addStatus}</p>}
        </div>
        <div className="rounded-xl border border-neutral-200 bg-white p-4">
          <h3 className="text-sm font-semibold text-neutral-900">Import from research</h3>
          <p className="mt-1 text-xs text-neutral-500">
            Import keywords from a saved keyword-research session (max 100 per import).
          </p>
          <input
            aria-label="Research session ID"
            className="mt-2 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={researchId}
            onChange={(e) => setResearchId(e.target.value)}
            placeholder="Research session ID"
          />
          <button
            type="button"
            onClick={() => void importFromResearch()}
            className="mt-2 rounded-md border border-neutral-300 px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50"
          >
            Import
          </button>
          {importStatus && <p className="mt-2 text-xs text-neutral-600">{importStatus}</p>}
        </div>
      </div>

      <div className="mt-6">
        {loading ? (
          <LoadingState />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No tracked keywords"
            description="Add keywords manually or import them from a research session."
          />
        ) : (
          <>
            <input
              type="search"
              aria-label="Search tracked keywords"
              placeholder="Search keywords…"
              className="mb-3 w-full max-w-xs rounded-md border border-neutral-300 px-3 py-1.5 text-sm"
              value={filterText}
              onChange={(e) => {
                setFilterText(e.target.value);
                setPage(1);
              }}
            />
            <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                  <tr>
                    <th className="px-4 py-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSortKey('keyword');
                          setSortAsc(sortKey === 'keyword' ? !sortAsc : true);
                        }}
                        className="uppercase hover:text-neutral-800"
                      >
                        Keyword
                      </button>
                    </th>
                    <th className="px-4 py-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSortKey('position');
                          setSortAsc(sortKey === 'position' ? !sortAsc : true);
                        }}
                        className="uppercase hover:text-neutral-800"
                      >
                        Position{' '}
                        {sortKey === 'position' && (
                          <span aria-hidden="true">{sortAsc ? '▲' : '▼'}</span>
                        )}
                      </button>
                    </th>
                    <th className="px-4 py-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSortKey('change');
                          setSortAsc(sortKey === 'change' ? !sortAsc : true);
                        }}
                        className="uppercase hover:text-neutral-800"
                      >
                        Change
                      </button>
                    </th>
                    <th className="px-4 py-2">Ranking URL</th>
                    <th className="px-4 py-2">Last checked</th>
                    <th className="px-4 py-2">Status</th>
                    <th className="px-4 py-2">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r.keyword.id} className="border-t border-neutral-100">
                      <td className="px-4 py-2 font-medium text-neutral-900">
                        {r.keyword.keyword}
                      </td>
                      <td className="px-4 py-2">
                        {r.current === null
                          ? '—'
                          : r.current.status !== 'success'
                            ? 'error'
                            : r.current.found && r.current.position !== null
                              ? `#${r.current.position}`
                              : `not in top ${config.observationDepth}`}
                      </td>
                      <td
                        className={`px-4 py-2 ${r.change !== null && r.change > 0 ? 'text-green-700' : r.change !== null && r.change < 0 ? 'text-red-700' : ''}`}
                      >
                        {changeLabel(r.change)}
                      </td>
                      <td className="max-w-xs truncate px-4 py-2 text-xs">
                        {r.current?.rankingUrl ? (
                          <a
                            href={r.current.rankingUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-brand-700 hover:underline"
                          >
                            {r.current.rankingUrl}
                          </a>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-4 py-2 text-xs text-neutral-500">
                        {formatDate(r.current?.observedAt ?? null)}
                      </td>
                      <td className="px-4 py-2 capitalize">{r.keyword.status}</td>
                      <td className="px-4 py-2 text-right">
                        <div className="flex justify-end gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => void runCheck(r.keyword.id)}
                            disabled={checkStatus[r.keyword.id] === 'checking'}
                            className="text-brand-700 hover:underline disabled:opacity-50"
                          >
                            {checkStatus[r.keyword.id] === 'checking' ? 'Checking…' : 'Check now'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void toggleKeyword(r.keyword.id, r.keyword.status)}
                            className="text-neutral-500 hover:underline"
                          >
                            {r.keyword.status === 'active' ? 'Pause' : 'Resume'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeKeyword(r.keyword.id)}
                            className="text-red-600 hover:underline"
                          >
                            Remove
                          </button>
                        </div>
                        {checkStatus[r.keyword.id] && checkStatus[r.keyword.id] !== 'checking' && (
                          <span className="mt-1 block text-[11px] text-neutral-500">
                            {checkStatus[r.keyword.id]}
                            {r.current?.found && r.current.position !== null
                              ? ''
                              : checkStatus[r.keyword.id] === 'not found'
                                ? ''
                                : ''}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex items-center justify-between text-xs text-neutral-500">
              <span>
                Showing {(page - 1) * PAGE_SIZE + 1}–
                {Math.min(page * PAGE_SIZE, visibleRows.length)} of {visibleRows.length}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage(page - 1)}
                  className="rounded border border-neutral-300 px-2 py-1 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= pageCount}
                  onClick={() => setPage(page + 1)}
                  className="rounded border border-neutral-300 px-2 py-1 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Competitors
// ---------------------------------------------------------------------------

function CompetitorsTab({ orgId, config }: { orgId: string; config: RankConfig }) {
  const [rows, setRows] = useState<CompetitorRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [domain, setDomain] = useState('');
  const [displayName, setDisplayName] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ items: CompetitorRow[] }>(
        `/api/rank-tracking/configs/${config.id}/competitors?orgId=${encodeURIComponent(orgId)}`,
      );
      setRows(data.items);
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
  }, [load]);

  async function add() {
    setError(null);
    try {
      await apiPost(`/api/rank-tracking/configs/${config.id}/competitors`, {
        orgId,
        domain: domain.trim(),
        displayName: displayName.trim() || null,
      });
      setDomain('');
      setDisplayName('');
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not add competitor');
    }
  }

  async function remove(id: string) {
    setError(null);
    try {
      await apiDelete(`/api/rank-tracking/competitors/${id}?orgId=${encodeURIComponent(orgId)}`);
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not remove competitor');
    }
  }

  return (
    <div>
      {error && (
        <div className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {error}
        </div>
      )}
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">Add competitor</h3>
        <p className="mt-1 text-xs text-neutral-500">
          Competing domain tracked against {config.targetDomain}. Positions come from the same
          stored SERP snapshots — no extra provider cost.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input
            aria-label="Competitor domain"
            className="w-56 rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={domain}
            onChange={(e) => setDomain(e.target.value)}
            placeholder="competitor.com"
          />
          <input
            aria-label="Display name"
            className="w-48 rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Display name (optional)"
          />
          <button
            type="button"
            onClick={() => void add()}
            className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            Add
          </button>
        </div>
      </div>

      <div className="mt-4">
        {loading ? (
          <LoadingState />
        ) : rows.length === 0 ? (
          <EmptyState
            title="No competitors"
            description="Add competitor domains to compare rankings."
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                <tr>
                  <th className="px-4 py-2">Domain</th>
                  <th className="px-4 py-2">Best position</th>
                  <th className="px-4 py-2">Your best</th>
                  <th className="px-4 py-2">Shared keywords</th>
                  <th className="px-4 py-2">They outrank you</th>
                  <th className="px-4 py-2">You outrank them</th>
                  <th className="px-4 py-2">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.competitor.id} className="border-t border-neutral-100">
                    <td className="px-4 py-2 font-medium text-neutral-900">
                      {r.competitor.displayName ?? r.competitor.domain}
                      {r.competitor.displayName && (
                        <span className="ml-1 text-xs text-neutral-500">
                          ({r.competitor.domain})
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2">{metric(r.competitorPosition)}</td>
                    <td className="px-4 py-2">{metric(r.targetPosition)}</td>
                    <td className="px-4 py-2">{r.sharedKeywords}</td>
                    <td className="px-4 py-2 text-red-700">{r.outranksTarget}</td>
                    <td className="px-4 py-2 text-green-700">{r.targetWins}</td>
                    <td className="px-4 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void remove(r.competitor.id)}
                        className="text-red-600 hover:underline"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Alerts
// ---------------------------------------------------------------------------

function AlertsTab({ orgId, config }: { orgId: string; config: RankConfig }) {
  const [rules, setRules] = useState<AlertRule[]>([]);
  const [events, setEvents] = useState<AlertEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [alertType, setAlertType] = useState<(typeof ALERT_EVENT_TYPES)[number]>('position_lost');
  const [threshold, setThreshold] = useState(3);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await apiFetch<{ rules: AlertRule[]; events: AlertEvent[] }>(
        `/api/rank-tracking/configs/${config.id}/alerts?orgId=${encodeURIComponent(orgId)}`,
      );
      setRules(data.rules);
      setEvents(data.events);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load alerts');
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
  }, [load]);

  async function createRule() {
    setError(null);
    try {
      await apiPost('/api/rank-tracking/alerts', {
        orgId,
        trackingConfigId: config.id,
        alertType,
        threshold:
          alertType === 'position_gained' || alertType === 'position_lost' ? threshold : null,
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not create alert rule');
    }
  }

  async function toggleRule(rule: AlertRule) {
    setError(null);
    try {
      await apiPatch(`/api/rank-tracking/alerts/${rule.id}`, {
        orgId,
        enabled: rule.enabled === 0,
      });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not update alert rule');
    }
  }

  async function acknowledge(id: string) {
    setError(null);
    try {
      await apiPost(`/api/rank-tracking/alerts/${id}/acknowledge`, { orgId });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not acknowledge alert');
    }
  }

  return (
    <div>
      {error && (
        <div className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {error}
        </div>
      )}

      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">Create alert rule</h3>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div>
            <label className="block text-xs font-medium text-neutral-600" htmlFor="alert-type">
              Alert type
            </label>
            <select
              id="alert-type"
              className="mt-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={alertType}
              onChange={(e) => setAlertType(e.target.value as (typeof ALERT_EVENT_TYPES)[number])}
            >
              {ALERT_EVENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </div>
          {(alertType === 'position_gained' || alertType === 'position_lost') && (
            <div>
              <label
                className="block text-xs font-medium text-neutral-600"
                htmlFor="alert-threshold"
              >
                Positions
              </label>
              <input
                id="alert-threshold"
                type="number"
                min={1}
                className="mt-1 w-24 rounded-md border border-neutral-300 px-3 py-2 text-sm"
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
              />
            </div>
          )}
          <button
            type="button"
            onClick={() => void createRule()}
            className="rounded-md bg-brand-600 px-3 py-2 text-sm font-medium text-white hover:bg-brand-700"
          >
            Create rule
          </button>
        </div>
      </div>

      {loading ? (
        <div className="mt-4">
          <LoadingState />
        </div>
      ) : (
        <>
          <h3 className="mt-6 text-sm font-semibold text-neutral-900">Rules</h3>
          {rules.length === 0 ? (
            <p className="mt-2 text-xs text-neutral-500">No alert rules yet.</p>
          ) : (
            <div className="mt-2 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                  <tr>
                    <th className="px-4 py-2">Type</th>
                    <th className="px-4 py-2">Threshold</th>
                    <th className="px-4 py-2">Enabled</th>
                    <th className="px-4 py-2">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((r) => (
                    <tr key={r.id} className="border-t border-neutral-100">
                      <td className="px-4 py-2 capitalize">{r.alertType.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-2">{r.threshold ?? '—'}</td>
                      <td className="px-4 py-2">{r.enabled === 1 ? 'Yes' : 'No'}</td>
                      <td className="px-4 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void toggleRule(r)}
                          className="text-brand-700 hover:underline"
                        >
                          {r.enabled === 1 ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h3 className="mt-6 text-sm font-semibold text-neutral-900">Events</h3>
          {events.length === 0 ? (
            <p className="mt-2 text-xs text-neutral-500">No alert events recorded.</p>
          ) : (
            <div className="mt-2 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                  <tr>
                    <th className="px-4 py-2">Type</th>
                    <th className="px-4 py-2">Message</th>
                    <th className="px-4 py-2">Date</th>
                    <th className="px-4 py-2">State</th>
                    <th className="px-4 py-2">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((e) => (
                    <tr key={e.id} className="border-t border-neutral-100">
                      <td className="px-4 py-2 capitalize">{e.eventType.replace(/_/g, ' ')}</td>
                      <td className="px-4 py-2">{e.message}</td>
                      <td className="px-4 py-2 text-xs text-neutral-500">
                        {formatDate(e.createdAt)}
                      </td>
                      <td className="px-4 py-2">{e.acknowledged === 1 ? 'Acknowledged' : 'New'}</td>
                      <td className="px-4 py-2 text-right">
                        {e.acknowledged === 0 && (
                          <button
                            type="button"
                            onClick={() => void acknowledge(e.id)}
                            className="text-brand-700 hover:underline"
                          >
                            Acknowledge
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings (config management + exports)
// ---------------------------------------------------------------------------

function SettingsTab({
  orgId,
  projectId,
  configs,
  onChanged,
  onError,
}: {
  orgId: string;
  projectId: string | null;
  configs: RankConfig[];
  onChanged: () => void;
  onError: (message: string) => void;
}) {
  const [exporting, setExporting] = useState(false);

  async function toggleStatus(config: RankConfig) {
    onError('');
    try {
      await apiPatch(`/api/rank-tracking/configs/${config.id}`, {
        orgId,
        status: config.status === 'active' ? 'paused' : 'active',
      });
      onChanged();
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not update configuration');
    }
  }

  async function removeConfig(config: RankConfig) {
    onError('');
    try {
      await apiDelete(`/api/rank-tracking/configs/${config.id}?orgId=${encodeURIComponent(orgId)}`);
      onChanged();
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not delete configuration');
    }
  }

  async function exportCsv(config: RankConfig) {
    setExporting(true);
    onError('');
    try {
      const created = await apiPost<{ export: { id: string } }>('/api/rank-tracking/exports', {
        orgId,
        trackingConfigId: config.id,
      });
      const res = await fetch(
        `/api/rank-tracking/exports/${created.export.id}/download?orgId=${encodeURIComponent(orgId)}`,
      );
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(disposition);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = match?.[1] ?? 'rank-tracking-export.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      onError(err instanceof ApiClientError ? err.message : 'Could not export CSV');
    } finally {
      setExporting(false);
    }
  }

  return (
    <div>
      <div className="rounded-xl border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">New configuration</h3>
        <div className="mt-3">
          <CreateConfigForm orgId={orgId} projectId={projectId} onCreated={onChanged} />
        </div>
      </div>

      <h3 className="mt-6 text-sm font-semibold text-neutral-900">Configurations</h3>
      <div className="mt-2 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
            <tr>
              <th className="px-4 py-2">Name</th>
              <th className="px-4 py-2">Domain</th>
              <th className="px-4 py-2">Location</th>
              <th className="px-4 py-2">Language</th>
              <th className="px-4 py-2">Device</th>
              <th className="px-4 py-2">Frequency</th>
              <th className="px-4 py-2">Next run</th>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {configs.map((c) => (
              <tr key={c.id} className="border-t border-neutral-100">
                <td className="px-4 py-2 font-medium text-neutral-900">{c.name}</td>
                <td className="px-4 py-2">{c.targetDomain}</td>
                <td className="px-4 py-2">{c.locationName}</td>
                <td className="px-4 py-2">{languageName(c.languageCode)}</td>
                <td className="px-4 py-2 capitalize">{c.deviceType}</td>
                <td className="px-4 py-2 capitalize">{c.frequency}</td>
                <td className="px-4 py-2 text-xs text-neutral-500">{formatDate(c.nextRunAt)}</td>
                <td className="px-4 py-2 capitalize">{c.status}</td>
                <td className="px-4 py-2 text-right">
                  <div className="flex justify-end gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => void exportCsv(c)}
                      disabled={exporting}
                      className="text-brand-700 hover:underline disabled:opacity-50"
                    >
                      {exporting ? 'Exporting…' : 'Export CSV'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void toggleStatus(c)}
                      className="text-neutral-500 hover:underline"
                    >
                      {c.status === 'active' ? 'Pause' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeConfig(c)}
                      className="text-red-600 hover:underline"
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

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
  const [locationCode, setLocationCode] = useState(2840);
  const [languageCode, setLanguageCode] = useState('en');
  const [deviceType, setDeviceType] = useState<'desktop' | 'mobile'>('desktop');
  const [frequency, setFrequency] = useState<'daily' | 'weekly'>('daily');
  const [depth, setDepth] = useState(100);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    setMessage(null);
    if (!name.trim() || !targetDomain.trim()) {
      setError('Name and target domain are required.');
      return;
    }
    setSaving(true);
    try {
      await apiPost('/api/rank-tracking/configs', {
        orgId,
        projectId: projectId ?? '',
        name: name.trim(),
        targetDomain: targetDomain.trim(),
        locationCode,
        languageCode,
        deviceType,
        frequency,
        observationDepth: depth,
      });
      setMessage('Configuration created. Add keywords to start tracking.');
      setName('');
      setTargetDomain('');
      onCreated();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not create configuration');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div>
        <label className="block text-xs font-medium text-neutral-600" htmlFor="rc-name">
          Configuration name
        </label>
        <input
          id="rc-name"
          className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Main domain — US"
        />
      </div>
      <div>
        <label className="block text-xs font-medium text-neutral-600" htmlFor="rc-domain">
          Target domain
        </label>
        <input
          id="rc-domain"
          className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
          value={targetDomain}
          onChange={(e) => setTargetDomain(e.target.value)}
          placeholder="example.com"
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-medium text-neutral-600" htmlFor="rc-location">
            Location
          </label>
          <select
            id="rc-location"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={locationCode}
            onChange={(e) => setLocationCode(Number(e.target.value))}
          >
            {LOCATIONS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-neutral-600" htmlFor="rc-language">
            Language
          </label>
          <select
            id="rc-language"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={languageCode}
            onChange={(e) => setLanguageCode(e.target.value)}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <span className="block text-xs font-medium text-neutral-600">Device</span>
          <select
            aria-label="Device type"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={deviceType}
            onChange={(e) => setDeviceType(e.target.value as 'desktop' | 'mobile')}
          >
            <option value="desktop">Desktop</option>
            <option value="mobile">Mobile</option>
          </select>
        </div>
        <div>
          <span className="block text-xs font-medium text-neutral-600">Frequency</span>
          <select
            aria-label="Check frequency"
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as 'daily' | 'weekly')}
          >
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-neutral-600" htmlFor="rc-depth">
            Depth
          </label>
          <input
            id="rc-depth"
            type="number"
            min={10}
            max={700}
            className="mt-1 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            value={depth}
            onChange={(e) => setDepth(Number(e.target.value))}
          />
        </div>
      </div>
      {message && <p className="text-xs text-green-700 md:col-span-2">{message}</p>}
      {error && (
        <p className="text-xs text-red-700 md:col-span-2" role="alert">
          {error}
        </p>
      )}
      <div>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={saving}
          className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {saving ? 'Creating…' : 'Create configuration'}
        </button>
      </div>
    </div>
  );
}

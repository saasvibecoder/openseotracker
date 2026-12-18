import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiClientError, apiFetch, apiPost } from '@/lib/api-client';
import { EmptyState, ErrorState, LoadingState } from './states';
import { LANGUAGES, LOCATIONS, languageName } from '@/lib/geo';

/**
 * Keyword research interface (Phase 2).
 *
 * Presentational island: it renders forms/tables and calls the authenticated
 * API. No provider credentials, no business logic, no direct DB access — the
 * server resolves organization, project, and permissions on every request.
 */

type ResearchType = 'suggestions' | 'metrics' | 'serp';
type Tab = 'research' | 'history' | 'usage';

interface KeywordResultRow {
  keyword: string;
  searchVolume: number | null;
  cpc: string | null;
  cpcCurrency: string | null;
  competition: string | null;
  competitionLevel: string | null;
  searchIntent: string | null;
  providerUpdatedAt: number | null;
  retrievedAt: number | null;
}

interface SerpItemRow {
  position: number;
  type: string;
  title: string | null;
  url: string | null;
  domain: string | null;
  description: string | null;
  displayedUrl: string | null;
}

interface ResearchRecord {
  id: string;
  seedKeyword: string;
  researchType: ResearchType;
  locationCode: number;
  locationName: string;
  languageCode: string;
  status: string;
  totalResults: number | null;
  createdAt: number;
  completedAt: number | null;
}

interface RunResult {
  research: ResearchRecord;
  results: KeywordResultRow[];
  serp: { snapshot: Record<string, unknown>; items: SerpItemRow[] } | null;
}

interface HistoryResponse {
  items: ResearchRecord[];
  total: number;
  page: number;
  pageSize: number;
}

interface UsageSummary {
  totalRequests: number;
  successCount: number;
  errorCount: number;
  keywordsResearched: number;
  totalCost: number | null;
  byEndpoint: { endpoint: string; requests: number; cost: number | null }[];
  byProject: { projectId: string | null; requests: number; cost: number | null }[];
}

/** Unavailable metrics show an em dash; zero is a real value and shows "0". */
function metric(value: number | string | null, suffix = ''): string {
  return value === null ? '—' : `${value}${suffix}`;
}

function formatDate(seconds: number | null): string {
  if (seconds === null) return '—';
  return new Date(seconds * 1000).toLocaleString();
}

export interface KeywordResearchProps {
  orgId: string;
}

export default function KeywordResearch({ orgId }: KeywordResearchProps) {
  const [tab, setTab] = useState<Tab>('research');
  const [researchType, setResearchType] = useState<ResearchType>('suggestions');

  const [keyword, setKeyword] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [locationCode, setLocationCode] = useState(2840);
  const [languageCode, setLanguageCode] = useState('en');
  const [device, setDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [limit, setLimit] = useState(50);

  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [validation, setValidation] = useState<string | null>(null);
  const [run, setRun] = useState<RunResult | null>(null);

  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyType, setHistoryType] = useState('');

  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [usageLoading, setUsageLoading] = useState(false);

  const [filterText, setFilterText] = useState('');
  const [sortKey, setSortKey] = useState<'keyword' | 'searchVolume' | 'cpc'>('searchVolume');
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(1);
  const RESULTS_PAGE_SIZE = 25; // page size for the client-side results table
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [exporting, setExporting] = useState(false);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const params = new URLSearchParams({ orgId, page: '1', pageSize: '25' });
      if (historyType) params.set('type', historyType);
      const data = await apiFetch<HistoryResponse>(`/api/keyword-research/history?${params}`);
      setHistory(data);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load research history');
    } finally {
      setHistoryLoading(false);
    }
  }, [orgId, historyType]);

  const loadUsage = useCallback(async () => {
    setUsageLoading(true);
    try {
      const data = await apiFetch<UsageSummary>(
        `/api/keyword-research/usage?orgId=${encodeURIComponent(orgId)}`,
      );
      setUsage(data);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not load usage');
    } finally {
      setUsageLoading(false);
    }
  }, [orgId]);

  useEffect(() => {
    if (tab !== 'history' && tab !== 'usage') return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      if (tab === 'history') await loadHistory();
      else await loadUsage();
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, loadHistory, loadUsage]);

  async function submitResearch() {
    setValidation(null);
    setError(null);
    if (researchType === 'metrics') {
      const keywords = keywordsText
        .split('\n')
        .map((k) => k.trim())
        .filter(Boolean)
        .slice(0, 700);
      if (keywords.length === 0) {
        setValidation('Enter at least one keyword (one per line).');
        return;
      }
      setRunning(true);
      try {
        const result = await apiPost<RunResult>('/api/keyword-research/metrics', {
          orgId,
          keywords,
          locationCode,
          languageCode,
          includeMonthlySearches: true,
        });
        setRun(result);
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Research failed');
      } finally {
        setRunning(false);
      }
      return;
    }

    if (keyword.trim().length < 2) {
      setValidation('Enter a keyword with at least 2 characters.');
      return;
    }
    setRunning(true);
    try {
      if (researchType === 'suggestions') {
        const result = await apiPost<RunResult>('/api/keyword-research/suggestions', {
          orgId,
          keyword: keyword.trim(),
          locationCode,
          languageCode,
          limit,
          offset: 0,
          includeSeedKeyword: true,
        });
        setRun(result);
      } else {
        const result = await apiPost<RunResult>('/api/keyword-research/serp', {
          orgId,
          keyword: keyword.trim(),
          locationCode,
          languageCode,
          device,
          depth: 100,
        });
        setRun(result);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Research failed');
    } finally {
      setRunning(false);
    }
  }

  async function exportCsv(researchId: string) {
    setExporting(true);
    setError(null);
    try {
      const created = await apiPost<{ export: { id: string } }>('/api/keyword-research/exports', {
        orgId,
        researchId,
      });
      const res = await fetch(
        `/api/keyword-research/exports/${created.export.id}/download?orgId=${encodeURIComponent(orgId)}`,
      );
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(disposition);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = match?.[1] ?? 'keyword-research-export.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch {
      setError('Could not export CSV');
    } finally {
      setExporting(false);
    }
  }

  async function openResearch(record: ResearchRecord) {
    setError(null);
    setTab('research');
    setRunning(true);
    try {
      const result = await apiFetch<RunResult>(
        `/api/keyword-research/history/${record.id}?orgId=${encodeURIComponent(orgId)}`,
      );
      setRun(result);
      setResearchType(record.researchType);
      setKeyword(record.seedKeyword);
      setLocationCode(record.locationCode);
      setLanguageCode(record.languageCode);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Could not open research');
    } finally {
      setRunning(false);
    }
  }

  const visibleRows = useMemo(() => {
    if (!run) return [];
    const text = filterText.trim().toLowerCase();
    const rows = text
      ? run.results.filter((r) => r.keyword.toLowerCase().includes(text))
      : run.results;
    const dir = sortAsc ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (sortKey === 'keyword') return a.keyword.localeCompare(b.keyword) * dir;
      const av = a[sortKey] === null ? -Infinity : Number(a[sortKey]);
      const bv = b[sortKey] === null ? -Infinity : Number(b[sortKey]);
      return (av - bv) * dir;
    });
  }, [run, filterText, sortKey, sortAsc]);

  const pageCount = Math.max(1, Math.ceil(visibleRows.length / RESULTS_PAGE_SIZE));
  const pageRows = visibleRows.slice((page - 1) * RESULTS_PAGE_SIZE, page * RESULTS_PAGE_SIZE);

  const inputClass =
    'w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 focus:border-brand-500 focus:outline-none';
  const labelClass = 'block text-xs font-medium text-neutral-600';

  return (
    <div>
      <div className="flex gap-1 border-b border-neutral-200" role="tablist">
        {(['research', 'history', 'usage'] as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={tab === t}
            onClick={() => setTab(t)}
            className={`rounded-t-md px-4 py-2 text-sm capitalize ${
              tab === t
                ? 'border-b-2 border-brand-600 font-medium text-brand-700'
                : 'text-neutral-500 hover:text-neutral-800'
            }`}
          >
            {t === 'research' ? 'Research' : t === 'history' ? 'History' : 'Usage'}
          </button>
        ))}
      </div>

      {error && (
        <div className="mt-4 rounded-md bg-red-50 px-4 py-3 text-sm text-red-700" role="alert">
          {error}
        </div>
      )}

      {tab === 'research' && (
        <div className="mt-6">
          <div className="rounded-xl border border-neutral-200 bg-white p-5">
            <div className="flex gap-2" role="group" aria-label="Research type">
              {(['suggestions', 'metrics', 'serp'] as ResearchType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setResearchType(t)}
                  aria-pressed={researchType === t}
                  className={`rounded-md px-3 py-1.5 text-sm capitalize ${
                    researchType === t
                      ? 'bg-brand-600 text-white'
                      : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                  }`}
                >
                  {t === 'serp' ? 'SERP' : t}
                </button>
              ))}
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {researchType === 'metrics' ? (
                <div className="md:col-span-2">
                  <label className={labelClass} htmlFor="kr-keywords">
                    Keywords (one per line, max 700)
                  </label>
                  <textarea
                    id="kr-keywords"
                    className={`${inputClass} mt-1 h-28`}
                    value={keywordsText}
                    onChange={(e) => setKeywordsText(e.target.value)}
                    placeholder={'best running shoes\nrunning shoes sale'}
                  />
                </div>
              ) : (
                <div>
                  <label className={labelClass} htmlFor="kr-keyword">
                    {researchType === 'serp' ? 'Keyword to inspect' : 'Seed keyword'}
                  </label>
                  <input
                    id="kr-keyword"
                    className={`${inputClass} mt-1`}
                    value={keyword}
                    onChange={(e) => setKeyword(e.target.value)}
                    placeholder="best running shoes"
                  />
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className={labelClass} htmlFor="kr-location">
                    Location
                  </label>
                  <select
                    id="kr-location"
                    className={`${inputClass} mt-1`}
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
                  <label className={labelClass} htmlFor="kr-language">
                    Language
                  </label>
                  <select
                    id="kr-language"
                    className={`${inputClass} mt-1`}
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

              {researchType === 'suggestions' && (
                <div>
                  <label className={labelClass} htmlFor="kr-limit">
                    Max results
                  </label>
                  <input
                    id="kr-limit"
                    type="number"
                    min={1}
                    max={200}
                    className={`${inputClass} mt-1`}
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                  />
                </div>
              )}

              {researchType === 'serp' && (
                <div>
                  <span className={labelClass}>Device</span>
                  <div className="mt-1 flex gap-2">
                    {(['desktop', 'mobile'] as const).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setDevice(d)}
                        aria-pressed={device === d}
                        className={`rounded-md px-3 py-1.5 text-sm capitalize ${
                          device === d
                            ? 'bg-brand-600 text-white'
                            : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {validation && (
              <p className="mt-3 text-sm text-amber-700" role="alert">
                {validation}
              </p>
            )}

            <button
              type="button"
              onClick={() => void submitResearch()}
              disabled={running}
              className="mt-4 rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {running ? 'Running…' : researchType === 'serp' ? 'Inspect SERP' : 'Run research'}
            </button>
          </div>

          {running && (
            <div className="mt-6">
              <LoadingState label="Running research…" />
            </div>
          )}

          {!running && run && run.research.status === 'failed' && (
            <div className="mt-6">
              <ErrorState title="Research failed" message="No results were stored for this run." />
            </div>
          )}

          {!running && run && run.research.status !== 'failed' && (
            <div className="mt-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-neutral-900">
                    {run.research.researchType === 'serp' ? 'SERP results' : 'Keyword results'} —{' '}
                    {run.research.seedKeyword}
                  </h2>
                  <p className="text-xs text-neutral-500">
                    {run.research.locationName} · {languageName(run.research.languageCode)} ·{' '}
                    {run.research.totalResults ?? 0} results · {formatDate(run.research.createdAt)}
                  </p>
                </div>
                {run.research.researchType !== 'serp' && (
                  <button
                    type="button"
                    onClick={() => void exportCsv(run.research.id)}
                    disabled={exporting}
                    className="rounded-md border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
                  >
                    {exporting ? 'Exporting…' : 'Export CSV'}
                  </button>
                )}
              </div>

              {run.research.researchType === 'serp' && run.serp ? (
                <SerpTable items={run.serp.items} />
              ) : (
                <ResultsTable
                  rows={pageRows}
                  total={visibleRows.length}
                  page={page}
                  pageCount={pageCount}
                  onPageChange={setPage}
                  filterText={filterText}
                  onFilterChange={(v) => {
                    setFilterText(v);
                    setPage(1);
                  }}
                  sortKey={sortKey}
                  sortAsc={sortAsc}
                  onSort={(key) => {
                    if (key === sortKey) setSortAsc(!sortAsc);
                    else {
                      setSortKey(key);
                      setSortAsc(false);
                    }
                  }}
                  selected={selected}
                  onSelect={(i, checked) => {
                    const next = new Set(selected);
                    if (checked) next.add(i);
                    else next.delete(i);
                    setSelected(next);
                  }}
                  pageSize={RESULTS_PAGE_SIZE}
                  pageOffset={(page - 1) * RESULTS_PAGE_SIZE}
                />
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="mt-6">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-neutral-900">Previous research sessions</h2>
            <select
              aria-label="Filter by research type"
              className="rounded-md border border-neutral-300 px-2 py-1 text-sm"
              value={historyType}
              onChange={(e) => setHistoryType(e.target.value)}
            >
              <option value="">All types</option>
              <option value="suggestions">Suggestions</option>
              <option value="metrics">Metrics</option>
              <option value="serp">SERP</option>
            </select>
          </div>
          <div className="mt-3">
            {historyLoading ? (
              <LoadingState />
            ) : history && history.items.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                    <tr>
                      <th className="px-4 py-2">Seed keyword</th>
                      <th className="px-4 py-2">Type</th>
                      <th className="px-4 py-2">Location</th>
                      <th className="px-4 py-2">Language</th>
                      <th className="px-4 py-2">Date</th>
                      <th className="px-4 py-2">Results</th>
                      <th className="px-4 py-2">Status</th>
                      <th className="px-4 py-2">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.items.map((r) => (
                      <tr key={r.id} className="border-t border-neutral-100">
                        <td className="px-4 py-2 font-medium text-neutral-900">{r.seedKeyword}</td>
                        <td className="px-4 py-2 capitalize">{r.researchType}</td>
                        <td className="px-4 py-2">{r.locationName}</td>
                        <td className="px-4 py-2">{languageName(r.languageCode)}</td>
                        <td className="px-4 py-2">{formatDate(r.createdAt)}</td>
                        <td className="px-4 py-2">{r.totalResults ?? '—'}</td>
                        <td className="px-4 py-2 capitalize">{r.status}</td>
                        <td className="px-4 py-2 text-right">
                          <button
                            type="button"
                            onClick={() => void openResearch(r)}
                            className="text-brand-700 hover:underline"
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState
                title="No research yet"
                description="Run your first keyword research to build history."
              />
            )}
          </div>
        </div>
      )}

      {tab === 'usage' && (
        <div className="mt-6">
          <h2 className="text-sm font-semibold text-neutral-900">Provider usage</h2>
          {usageLoading ? (
            <div className="mt-3">
              <LoadingState />
            </div>
          ) : usage ? (
            <div className="mt-3">
              <div className="grid gap-4 sm:grid-cols-4">
                <UsageCard label="Provider requests" value={String(usage.totalRequests)} />
                <UsageCard label="Successful" value={String(usage.successCount)} />
                <UsageCard label="Keywords researched" value={String(usage.keywordsResearched)} />
                <UsageCard
                  label="Reported cost"
                  value={usage.totalCost === null ? '—' : `$${usage.totalCost.toFixed(4)} USD`}
                />
              </div>
              {usage.byEndpoint.length > 0 && (
                <div className="mt-6 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
                      <tr>
                        <th className="px-4 py-2">Endpoint</th>
                        <th className="px-4 py-2">Requests</th>
                        <th className="px-4 py-2">Reported cost</th>
                      </tr>
                    </thead>
                    <tbody>
                      {usage.byEndpoint.map((e) => (
                        <tr key={e.endpoint} className="border-t border-neutral-100">
                          <td className="px-4 py-2 font-mono text-xs">{e.endpoint}</td>
                          <td className="px-4 py-2">{e.requests}</td>
                          <td className="px-4 py-2">
                            {e.cost === null ? '—' : `$${e.cost.toFixed(4)}`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {usage.errorCount > 0 && (
                <p className="mt-3 text-xs text-neutral-500">
                  {usage.errorCount} failed request(s) recorded — failed calls carry no reported
                  cost.
                </p>
              )}
            </div>
          ) : (
            <EmptyState
              title="No usage data"
              description="Provider usage appears after research runs."
            />
          )}
        </div>
      )}
    </div>
  );
}

function UsageCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-4">
      <p className="text-xs text-neutral-500 uppercase">{label}</p>
      <p className="mt-1 text-xl font-semibold text-neutral-900">{value}</p>
    </div>
  );
}

const COLUMNS: { key: 'keyword' | 'searchVolume' | 'cpc'; label: string }[] = [
  { key: 'keyword', label: 'Keyword' },
  { key: 'searchVolume', label: 'Volume' },
  { key: 'cpc', label: 'CPC' },
];

function ResultsTable({
  rows,
  total,
  page,
  pageCount,
  onPageChange,
  filterText,
  onFilterChange,
  sortKey,
  sortAsc,
  onSort,
  selected,
  onSelect,
  pageOffset,
  pageSize,
}: {
  rows: KeywordResultRow[];
  total: number;
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
  filterText: string;
  onFilterChange: (value: string) => void;
  sortKey: 'keyword' | 'searchVolume' | 'cpc';
  sortAsc: boolean;
  onSort: (key: 'keyword' | 'searchVolume' | 'cpc') => void;
  selected: Set<number>;
  onSelect: (index: number, checked: boolean) => void;
  pageOffset: number;
  pageSize: number;
}) {
  if (total === 0) {
    return <EmptyState title="No results" description="No keywords matched this research." />;
  }
  return (
    <div className="mt-3">
      <input
        type="search"
        aria-label="Search within results"
        placeholder="Search within results…"
        className="mb-3 w-full max-w-xs rounded-md border border-neutral-300 px-3 py-1.5 text-sm"
        value={filterText}
        onChange={(e) => onFilterChange(e.target.value)}
      />
      <div className="overflow-x-auto rounded-xl border border-neutral-200 bg-white">
        <table className="w-full text-left text-sm">
          <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
            <tr>
              <th className="px-3 py-2">
                <span className="sr-only">Select</span>
              </th>
              {COLUMNS.map((c) => (
                <th key={c.key} className="px-4 py-2">
                  <button
                    type="button"
                    onClick={() => onSort(c.key)}
                    className="flex items-center gap-1 uppercase hover:text-neutral-800"
                  >
                    {c.label}
                    {sortKey === c.key && <span aria-hidden="true">{sortAsc ? '▲' : '▼'}</span>}
                  </button>
                </th>
              ))}
              <th className="px-4 py-2">Competition</th>
              <th className="px-4 py-2">Level</th>
              <th className="px-4 py-2">Intent</th>
              <th className="px-4 py-2">Updated</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={`${r.keyword}-${i}`} className="border-t border-neutral-100">
                <td className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={`Select ${r.keyword}`}
                    checked={selected.has(pageOffset + i)}
                    onChange={(e) => onSelect(pageOffset + i, e.target.checked)}
                  />
                </td>
                <td className="px-4 py-2 font-medium text-neutral-900">{r.keyword}</td>
                <td className="px-4 py-2">{metric(r.searchVolume)}</td>
                <td className="px-4 py-2">
                  {r.cpc === null ? '—' : `${r.cpc} ${r.cpcCurrency ?? ''}`.trim()}
                </td>
                <td className="px-4 py-2">{metric(r.competition)}</td>
                <td className="px-4 py-2 capitalize">{r.competitionLevel ?? '—'}</td>
                <td className="px-4 py-2 capitalize">{r.searchIntent ?? '—'}</td>
                <td className="px-4 py-2 text-xs text-neutral-500">
                  {formatDate(r.providerUpdatedAt)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex items-center justify-between text-xs text-neutral-500">
        <span>
          Showing {pageOffset + 1}–{Math.min(pageOffset + pageSize, total)} of {total}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            className="rounded border border-neutral-300 px-2 py-1 disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= pageCount}
            onClick={() => onPageChange(page + 1)}
            className="rounded border border-neutral-300 px-2 py-1 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

function SerpTable({ items }: { items: SerpItemRow[] }) {
  if (items.length === 0) {
    return <EmptyState title="No SERP results" description="No organic results were returned." />;
  }
  return (
    <div className="mt-3 overflow-x-auto rounded-xl border border-neutral-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="bg-neutral-50 text-xs text-neutral-500 uppercase">
          <tr>
            <th className="px-4 py-2">#</th>
            <th className="px-4 py-2">Type</th>
            <th className="px-4 py-2">Title</th>
            <th className="px-4 py-2">Domain</th>
            <th className="px-4 py-2">URL</th>
            <th className="px-4 py-2">Description</th>
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.position} className="border-t border-neutral-100 align-top">
              <td className="px-4 py-2 font-medium">{item.position}</td>
              <td className="px-4 py-2 text-xs capitalize">{item.type}</td>
              <td className="max-w-xs px-4 py-2">{item.title ?? '—'}</td>
              <td className="px-4 py-2 text-xs">{item.domain ?? '—'}</td>
              <td className="max-w-xs px-4 py-2">
                {item.url ? (
                  <a
                    href={item.url}
                    className="text-brand-700 hover:underline"
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    {item.displayedUrl ?? item.url}
                  </a>
                ) : (
                  '—'
                )}
              </td>
              <td className="max-w-md px-4 py-2 text-xs text-neutral-600">
                {item.description ?? '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

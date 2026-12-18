import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, apiDelete, apiFetch, apiPatch, apiPost } from '@/lib/api-client';
import { EmptyState, ErrorState, LoadingState } from './states';

/**
 * Site audit interface (Phase 5).
 *
 * Presentational island: renders configuration forms, run controls, and
 * issue/page tables, calling the authenticated site-audit API. All figures
 * come from persisted audit data; unavailable metrics render "—".
 */

type Tab = 'overview' | 'pages' | 'issues' | 'links' | 'sitemaps' | 'history' | 'settings';

interface AuditConfig {
  id: string;
  name: string;
  targetUrl: string;
  normalizedDomain: string;
  crawlLimit: number;
  maxDepth: number;
  includeSubdomains: boolean;
  respectRobots: boolean;
  crawlFrequency: string;
  status: string;
}

interface AuditRun {
  id: string;
  configId: string;
  status: string;
  startedAt: number | null;
  completedAt: number | null;
  discoveredPages: number;
  crawledPages: number;
  failedPages: number;
  totalIssues: number;
  criticalIssues: number;
  highIssues: number;
  mediumIssues: number;
  lowIssues: number;
  createdAt: number;
}

interface AuditPage {
  id: string;
  url: string;
  httpStatus: number | null;
  title: string | null;
  h1: string | null;
  canonicalUrl: string | null;
  isIndexable: boolean | null;
  wordCount: number | null;
  responseTimeMs: number | null;
  crawlDepth: number | null;
}

interface AuditIssue {
  id: string;
  issueType: string;
  category: string;
  severity: string;
  description: string;
  evidence: string | null;
  recommendation: string | null;
  status: string;
  internalNotes: string | null;
}

interface AuditLink {
  id: string;
  destinationUrl: string;
  linkType: string;
  anchorText: string | null;
  isFollow: boolean;
  httpStatus: number | null;
}

interface AuditSitemap {
  id: string;
  sitemapUrl: string;
  sitemapType: string;
  status: string;
  discoveredUrls: number;
  validUrls: number;
  errorMessage: string | null;
}

interface StatusResponse {
  run: AuditRun;
  pageCounts: { total: number; crawled: number; failed: number };
}

const SEVERITY_STYLES: Record<string, string> = {
  critical: 'bg-red-100 text-red-800',
  high: 'bg-orange-100 text-orange-800',
  medium: 'bg-amber-100 text-amber-800',
  low: 'bg-neutral-100 text-neutral-700',
};

function dash(value: number | string | boolean | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}

function formatDate(epochSeconds: number | null): string {
  if (!epochSeconds) return '—';
  return new Date(epochSeconds * 1000).toLocaleString();
}

export default function SiteAudit({
  orgId,
  projectId,
}: {
  orgId: string;
  projectId: string | null;
}) {
  const [tab, setTab] = useState<Tab>('overview');
  const [configs, setConfigs] = useState<AuditConfig[]>([]);
  const [selectedConfigId, setSelectedConfigId] = useState<string | null>(null);
  const [runs, setRuns] = useState<AuditRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [pages, setPages] = useState<AuditPage[]>([]);
  const [issues, setIssues] = useState<AuditIssue[]>([]);
  const [links, setLinks] = useState<AuditLink[]>([]);
  const [sitemaps, setSitemaps] = useState<AuditSitemap[]>([]);
  const [history, setHistory] = useState<{
    newIssues: number;
    resolvedIssues: number;
    persistentIssues: number;
    previous: AuditRun | null;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState({
    name: '',
    targetUrl: '',
    crawlLimit: '100',
    maxDepth: '3',
    includeSubdomains: false,
    respectRobots: true,
    sitemapUrl: '',
    excludedPaths: '',
    crawlFrequency: 'manual',
  });

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ items: AuditConfig[] }>(
        `/api/site-audits/configs?orgId=${encodeURIComponent(orgId)}${projectId ? `&projectId=${encodeURIComponent(projectId)}` : ''}`,
      );
      setConfigs(data.items);
      if (data.items.length > 0 && !selectedConfigId) setSelectedConfigId(data.items[0]!.id);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load audit configurations');
    } finally {
      setLoading(false);
    }
  }, [orgId, projectId, selectedConfigId]);

  const loadRuns = useCallback(
    async (configId: string) => {
      try {
        const data = await apiFetch<{ items: AuditRun[] }>(
          `/api/site-audits/configs/${encodeURIComponent(configId)}/runs?orgId=${encodeURIComponent(orgId)}`,
        );
        setRuns(data.items);
        if (data.items.length > 0) setSelectedRunId(data.items[0]!.id);
        else setSelectedRunId(null);
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to load audit runs');
      }
    },
    [orgId],
  );

  const loadStatus = useCallback(
    async (runId: string) => {
      try {
        const data = await apiFetch<StatusResponse>(
          `/api/site-audits/${encodeURIComponent(runId)}/status?orgId=${encodeURIComponent(orgId)}`,
        );
        setStatus(data);
      } catch {
        setStatus(null);
      }
    },
    [orgId],
  );

  const loadTabData = useCallback(async () => {
    if (!selectedRunId || !projectId) return;
    setError(null);
    const base = `/api/site-audits/${encodeURIComponent(selectedRunId)}`;
    const qs = `orgId=${encodeURIComponent(orgId)}&projectId=${encodeURIComponent(projectId)}`;
    try {
      if (tab === 'pages') {
        const data = await apiFetch<{ items: AuditPage[] }>(`${base}/pages?${qs}&limit=100`);
        setPages(data.items);
      } else if (tab === 'issues') {
        const data = await apiFetch<{ items: AuditIssue[] }>(`${base}/issues?${qs}&limit=100`);
        setIssues(data.items);
      } else if (tab === 'links') {
        const data = await apiFetch<{ items: AuditLink[] }>(`${base}/links?${qs}&limit=100`);
        setLinks(data.items);
      } else if (tab === 'sitemaps') {
        const data = await apiFetch<{ items: AuditSitemap[] }>(`${base}/sitemaps?${qs}`);
        setSitemaps(data.items);
      } else if (tab === 'history') {
        const data = await apiFetch<{
          newIssues: number;
          resolvedIssues: number;
          persistentIssues: number;
          previous: AuditRun | null;
        }>(`${base}/history?${qs}`);
        setHistory(data);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load audit data');
    }
  }, [selectedRunId, projectId, orgId, tab]);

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
    if (!selectedRunId) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await loadStatus(selectedRunId);
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedRunId, loadStatus]);

  useEffect(() => {
    if (!selectedRunId) return;
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) await loadTabData();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadTabData, selectedRunId]);

  const createConfig = async (): Promise<void> => {
    if (!projectId) {
      setError('Select a project first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await apiPost('/api/site-audits/configs', {
        orgId,
        projectId,
        name: form.name,
        targetUrl: form.targetUrl,
        crawlLimit: Number(form.crawlLimit) || 100,
        maxDepth: Number(form.maxDepth) || 3,
        includeSubdomains: form.includeSubdomains,
        respectRobots: form.respectRobots,
        sitemapUrl: form.sitemapUrl || null,
        excludedPaths: form.excludedPaths
          ? form.excludedPaths
              .split('\n')
              .map((s) => s.trim())
              .filter(Boolean)
          : [],
        crawlFrequency: form.crawlFrequency,
      });
      setForm({
        name: '',
        targetUrl: '',
        crawlLimit: '100',
        maxDepth: '3',
        includeSubdomains: false,
        respectRobots: true,
        sitemapUrl: '',
        excludedPaths: '',
        crawlFrequency: 'manual',
      });
      await loadConfigs();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : 'Failed to create audit configuration',
      );
    } finally {
      setBusy(false);
    }
  };

  const startAudit = async (configId: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await apiPost(`/api/site-audits/${encodeURIComponent(configId)}/run`, { orgId });
      await loadRuns(configId);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to start audit');
    } finally {
      setBusy(false);
    }
  };

  const cancelAudit = async (runId: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await apiPost(
        `/api/site-audits/${encodeURIComponent(runId)}/cancel?orgId=${encodeURIComponent(orgId)}`,
        {},
      );
      if (selectedConfigId) await loadRuns(selectedConfigId);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to cancel audit');
    } finally {
      setBusy(false);
    }
  };

  const deleteConfig = async (configId: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await apiDelete(
        `/api/site-audits/configs/${encodeURIComponent(configId)}?orgId=${encodeURIComponent(orgId)}`,
      );
      setSelectedConfigId(null);
      await loadConfigs();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to delete configuration');
    } finally {
      setBusy(false);
    }
  };

  const updateIssue = async (
    issueId: string,
    patch: { status?: string; internalNotes?: string },
  ): Promise<void> => {
    if (!projectId) return;
    setError(null);
    try {
      await apiPatch(`/api/site-audits/issues/${encodeURIComponent(issueId)}`, {
        orgId,
        projectId,
        ...patch,
      });
      await loadTabData();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update issue');
    }
  };

  const exportReport = async (format: string): Promise<void> => {
    if (!projectId || !selectedRunId) return;
    setBusy(true);
    setError(null);
    try {
      const report = await apiPost<{ id: string; status: string }>(
        `/api/site-audits/${encodeURIComponent(selectedRunId)}/export`,
        { orgId, projectId, format },
      );
      const params = `orgId=${encodeURIComponent(orgId)}&projectId=${encodeURIComponent(projectId)}`;
      const url = `/api/site-audits/exports/${encodeURIComponent(report.id)}?${params}`;
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.rel = 'noopener';
      anchor.click();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to generate export');
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <LoadingState label="Loading audit configurations…" />;

  return (
    <div className="space-y-6">
      {error && <ErrorState message={error} onRetry={() => setError(null)} />}

      <div className="flex flex-wrap gap-2" role="tablist">
        {(['overview', 'pages', 'issues', 'links', 'sitemaps', 'history', 'settings'] as Tab[]).map(
          (t) => (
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
          ),
        )}
      </div>

      {tab === 'overview' && (
        <div className="space-y-4">
          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-neutral-900">Configurations</h2>
            {configs.length === 0 ? (
              <EmptyState
                title="No audit configurations yet"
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
                        {config.normalizedDomain} · limit {config.crawlLimit} · depth{' '}
                        {config.maxDepth} ·{' '}
                        {config.respectRobots ? 'robots respected' : 'robots ignored'} ·{' '}
                        {config.status}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      <button
                        disabled={busy || config.status !== 'active'}
                        onClick={() => void startAudit(config.id)}
                        className="rounded-md bg-neutral-900 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                      >
                        Start audit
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

          {runs.length > 0 && (
            <div className="rounded-lg border border-neutral-200 bg-white p-4">
              <h2 className="text-sm font-semibold text-neutral-900">Runs</h2>
              <table className="mt-3 w-full text-left text-xs">
                <thead className="text-neutral-500">
                  <tr>
                    <th className="py-1">Created</th>
                    <th className="py-1">Status</th>
                    <th className="py-1">Discovered</th>
                    <th className="py-1">Crawled</th>
                    <th className="py-1">Failed</th>
                    <th className="py-1">Issues</th>
                    <th className="py-1">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {runs.map((run) => (
                    <tr key={run.id} className={selectedRunId === run.id ? 'bg-neutral-50' : ''}>
                      <td className="py-1.5">{formatDate(run.createdAt)}</td>
                      <td className="py-1.5">{run.status}</td>
                      <td className="py-1.5">{dash(run.discoveredPages)}</td>
                      <td className="py-1.5">{dash(run.crawledPages)}</td>
                      <td className="py-1.5">{dash(run.failedPages)}</td>
                      <td className="py-1.5">
                        {dash(run.totalIssues)}
                        {run.totalIssues > 0 && (
                          <span className="ml-1 text-neutral-500">
                            (C:{run.criticalIssues} H:{run.highIssues} M:{run.mediumIssues} L:
                            {run.lowIssues})
                          </span>
                        )}
                      </td>
                      <td className="py-1.5">
                        <div className="flex gap-2">
                          <button
                            className="text-blue-700 hover:underline"
                            onClick={() => {
                              setSelectedRunId(run.id);
                              setTab('issues');
                            }}
                          >
                            Issues
                          </button>
                          {(run.status === 'pending' || run.status === 'running') && (
                            <button
                              className="text-red-700 hover:underline"
                              onClick={() => void cancelAudit(run.id)}
                            >
                              Cancel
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

          {status && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: 'Pages discovered', value: status.run.discoveredPages },
                { label: 'Pages crawled', value: status.run.crawledPages },
                { label: 'Failed pages', value: status.run.failedPages },
                { label: 'Total issues', value: status.run.totalIssues },
              ].map((card) => (
                <div key={card.label} className="rounded-lg border border-neutral-200 bg-white p-3">
                  <p className="text-xs text-neutral-500">{card.label}</p>
                  <p className="mt-1 text-xl font-semibold text-neutral-900">{dash(card.value)}</p>
                </div>
              ))}
            </div>
          )}

          {status && (status.run.status === 'pending' || status.run.status === 'running') && (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
              Audit is {status.run.status}. {status.pageCounts.crawled}/{status.pageCounts.total}{' '}
              pages processed.
            </div>
          )}

          <div className="rounded-lg border border-neutral-200 bg-white p-4">
            <h2 className="text-sm font-semibold text-neutral-900">Reports</h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {(['csv_issues', 'csv_pages', 'pdf', 'json'] as const).map((format) => (
                <button
                  key={format}
                  disabled={busy || !selectedRunId || status?.run.status !== 'completed'}
                  onClick={() => void exportReport(format)}
                  className="rounded-md border border-neutral-300 px-3 py-1.5 text-xs font-medium text-neutral-700 disabled:opacity-50"
                >
                  Export {format}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-neutral-500">
              Exports require a completed audit and are generated from persisted data.
            </p>
          </div>
        </div>
      )}

      {tab === 'pages' && (
        <DataTable
          empty={pages.length === 0}
          emptyMessage="No crawled pages recorded for this run."
          columns={['URL', 'Status', 'Title', 'Indexable', 'Words', 'Depth']}
          rows={pages.map((page) => [
            <span key="url" className="block max-w-xs truncate" title={page.url}>
              {page.url}
            </span>,
            dash(page.httpStatus),
            <span key="t" className="block max-w-[12rem] truncate">
              {dash(page.title)}
            </span>,
            page.isIndexable === null ? '—' : page.isIndexable ? 'yes' : 'no',
            dash(page.wordCount),
            dash(page.crawlDepth),
          ])}
        />
      )}

      {tab === 'issues' && (
        <div className="space-y-3">
          {issues.length === 0 ? (
            <EmptyState title="No issues detected" description="This run has no recorded issues." />
          ) : (
            issues.map((issue) => (
              <div key={issue.id} className="rounded-lg border border-neutral-200 bg-white p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded px-2 py-0.5 text-xs font-medium ${SEVERITY_STYLES[issue.severity] ?? 'bg-neutral-100 text-neutral-700'}`}
                  >
                    {issue.severity}
                  </span>
                  <span className="text-sm font-medium text-neutral-900">{issue.issueType}</span>
                  <span className="text-xs text-neutral-500">{issue.category}</span>
                  <span className="ml-auto text-xs text-neutral-500">status: {issue.status}</span>
                </div>
                <p className="mt-2 text-xs text-neutral-600">
                  {issue.evidence ?? issue.description}
                </p>
                {issue.recommendation && (
                  <p className="mt-1 text-xs text-neutral-500">Fix: {issue.recommendation}</p>
                )}
                <div className="mt-2 flex gap-2">
                  {issue.status !== 'resolved' && (
                    <button
                      className="text-xs text-green-700 hover:underline"
                      onClick={() => void updateIssue(issue.id, { status: 'resolved' })}
                    >
                      Mark resolved
                    </button>
                  )}
                  {issue.status !== 'ignored' && (
                    <button
                      className="text-xs text-neutral-600 hover:underline"
                      onClick={() => void updateIssue(issue.id, { status: 'ignored' })}
                    >
                      Ignore
                    </button>
                  )}
                  {issue.status !== 'open' && (
                    <button
                      className="text-xs text-blue-700 hover:underline"
                      onClick={() => void updateIssue(issue.id, { status: 'reopened' })}
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'links' && (
        <DataTable
          empty={links.length === 0}
          emptyMessage="No links recorded for this run."
          columns={['Destination', 'Type', 'Anchor', 'Follow', 'HTTP']}
          rows={links.map((link) => [
            <span key="d" className="block max-w-xs truncate" title={link.destinationUrl}>
              {link.destinationUrl}
            </span>,
            link.linkType,
            <span key="a" className="block max-w-[10rem] truncate">
              {dash(link.anchorText)}
            </span>,
            link.isFollow ? 'follow' : 'nofollow',
            dash(link.httpStatus),
          ])}
        />
      )}

      {tab === 'sitemaps' && (
        <DataTable
          empty={sitemaps.length === 0}
          emptyMessage="No sitemap discovery results for this run."
          columns={['Sitemap', 'Type', 'Status', 'URLs', 'Error']}
          rows={sitemaps.map((sitemap) => [
            <span key="s" className="block max-w-xs truncate" title={sitemap.sitemapUrl}>
              {sitemap.sitemapUrl}
            </span>,
            sitemap.sitemapType,
            sitemap.status,
            `${sitemap.validUrls}/${sitemap.discoveredUrls}`,
            <span key="e" className="block max-w-[12rem] truncate">
              {dash(sitemap.errorMessage)}
            </span>,
          ])}
        />
      )}

      {tab === 'history' && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4 text-sm">
          {!history ? (
            <LoadingState label="Loading comparison…" />
          ) : !history.previous ? (
            <EmptyState
              title="No comparison available"
              description="No previous completed audit to compare with yet."
            />
          ) : (
            <ul className="space-y-1 text-neutral-700">
              <li>New issues: {history.newIssues}</li>
              <li>Resolved issues: {history.resolvedIssues}</li>
              <li>Persistent issues: {history.persistentIssues}</li>
            </ul>
          )}
        </div>
      )}

      {tab === 'settings' && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-neutral-900">New audit configuration</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <input
              aria-label="Configuration name"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              placeholder="Name"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            <input
              aria-label="Target URL"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              placeholder="https://example.com"
              value={form.targetUrl}
              onChange={(e) => setForm({ ...form, targetUrl: e.target.value })}
            />
            <input
              aria-label="Crawl limit"
              type="number"
              min="1"
              max="1000"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={form.crawlLimit}
              onChange={(e) => setForm({ ...form, crawlLimit: e.target.value })}
            />
            <input
              aria-label="Max depth"
              type="number"
              min="0"
              max="10"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={form.maxDepth}
              onChange={(e) => setForm({ ...form, maxDepth: e.target.value })}
            />
            <input
              aria-label="Sitemap URL (optional)"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              placeholder="Sitemap URL (optional)"
              value={form.sitemapUrl}
              onChange={(e) => setForm({ ...form, sitemapUrl: e.target.value })}
            />
            <select
              aria-label="Crawl frequency"
              className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
              value={form.crawlFrequency}
              onChange={(e) => setForm({ ...form, crawlFrequency: e.target.value })}
            >
              <option value="manual">Manual</option>
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </div>
          <textarea
            aria-label="Excluded paths"
            className="mt-3 w-full rounded-md border border-neutral-300 px-3 py-2 text-sm"
            rows={2}
            placeholder="Excluded path patterns, one per line (e.g. /blog/*)"
            value={form.excludedPaths}
            onChange={(e) => setForm({ ...form, excludedPaths: e.target.value })}
          />
          <div className="mt-3 flex gap-4 text-sm text-neutral-700">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.includeSubdomains}
                onChange={(e) => setForm({ ...form, includeSubdomains: e.target.checked })}
              />
              Include subdomains
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={form.respectRobots}
                onChange={(e) => setForm({ ...form, respectRobots: e.target.checked })}
              />
              Respect robots.txt
            </label>
          </div>
          <button
            disabled={busy || !form.name || !form.targetUrl}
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

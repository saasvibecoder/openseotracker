import { useCallback, useEffect, useState } from 'react';
import { ApiClientError, apiDelete, apiFetch, apiPatch, apiPost } from '@/lib/api-client';
import { EmptyState, ErrorState, LoadingState } from './states';

/**
 * AI visibility interface (Phase 7).
 *
 * Presentational island: monitors how a target brand/domain appears in
 * AI-generated answers across the org's configured engines. All figures come
 * from persisted run data; missing values render "—".
 */

type Tab = 'overview' | 'prompts' | 'runs' | 'competitors' | 'settings';

interface AiConfig {
  id: string;
  name: string;
  targetBrand: string;
  targetDomain: string;
  engines: string[];
  frequency: string;
  status: string;
  nextRunAt: number | null;
}

interface AiPrompt {
  id: string;
  prompt: string;
  category: string;
  status: string;
}

interface AiRun {
  id: string;
  runType: string;
  status: string;
  promptsTotal: number;
  responsesTotal: number;
  responsesFailed: number;
  mentionsTotal: number;
  citationsTotal: number;
  tokensIn: number;
  tokensOut: number;
  errorMessage: string | null;
  createdAt: number;
}

interface AiCompetitor {
  id: string;
  name: string;
  domain: string | null;
}

interface Overview {
  latestRunId: string | null;
  runsTotal: number;
  responsesTotal: number;
  brandMentions: number;
  competitorMentions: Array<{ name: string; mentions: number }>;
  shareOfVoice: Array<{ name: string; mentions: number; sharePercent: number }>;
  sentiment: { positive: number; neutral: number; negative: number };
  citationsTotal: number;
  targetDomainCitations: number;
  topCitedDomains: Array<{ domain: string; count: number }>;
  engineComparison: Array<{
    engine: string;
    responses: number;
    brandMentions: number;
    citations: number;
  }>;
  promptCoverage: { promptsTotal: number; promptsMentioned: number };
}

interface AiProviderView {
  id: string;
  provider: string;
  label: string;
  keyPreview: string;
  enabled: boolean;
  lastTestStatus: string | null;
}

const ENGINES = ['openai', 'anthropic', 'gemini', 'openai_compatible'] as const;

function dash(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : String(value);
}

export default function AiVisibility({
  orgId,
  projectId,
}: {
  orgId: string;
  projectId: string | null;
}) {
  const [tab, setTab] = useState<Tab>('overview');
  const [configs, setConfigs] = useState<AiConfig[] | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [providers, setProviders] = useState<AiProviderView[]>([]);
  const [prompts, setPrompts] = useState<AiPrompt[]>([]);
  const [runs, setRuns] = useState<AiRun[]>([]);
  const [competitors, setCompetitors] = useState<AiCompetitor[]>([]);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(false);

  const selected = configs?.find((config) => config.id === selectedId) ?? null;

  const loadConfigs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ configs: AiConfig[] }>(
        `/api/ai-visibility/configs?orgId=${encodeURIComponent(orgId)}`,
      );
      setConfigs(data.configs);
      setSelectedId((current) => current ?? data.configs[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load configurations');
    } finally {
      setLoading(false);
    }
  }, [orgId]);

  const loadProviders = useCallback(async () => {
    try {
      const data = await apiFetch<{ providers: AiProviderView[] }>(
        `/api/ai/providers?orgId=${encodeURIComponent(orgId)}`,
      );
      setProviders(data.providers);
    } catch {
      setProviders([]);
    }
  }, [orgId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled) {
        await loadConfigs();
        await loadProviders();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadConfigs, loadProviders]);

  const loadDetail = useCallback(async () => {
    if (!selectedId) return;
    setError(null);
    try {
      const org = `orgId=${encodeURIComponent(orgId)}`;
      const [promptData, runData, competitorData, overviewData] = await Promise.all([
        apiFetch<{ prompts: AiPrompt[] }>(
          `/api/ai-visibility/configs/${selectedId}/prompts?${org}`,
        ),
        apiFetch<{ runs: AiRun[] }>(`/api/ai-visibility/configs/${selectedId}/runs?${org}`),
        apiFetch<{ competitors: AiCompetitor[] }>(
          `/api/ai-visibility/configs/${selectedId}/competitors?${org}`,
        ),
        apiFetch<{ overview: Overview }>(
          `/api/ai-visibility/configs/${selectedId}/overview?${org}`,
        ),
      ]);
      setPrompts(promptData.prompts);
      setRuns(runData.runs);
      setCompetitors(competitorData.competitors);
      setOverview(overviewData.overview);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to load details');
    }
  }, [orgId, selectedId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (!cancelled && selectedId && tab !== 'settings') await loadDetail();
    })();
    return () => {
      cancelled = true;
    };
  }, [loadDetail, selectedId, tab]);

  const runNow = useCallback(async () => {
    if (!selectedId) return;
    setBusy(true);
    setError(null);
    try {
      await apiPost(
        `/api/ai-visibility/configs/${selectedId}/run?orgId=${encodeURIComponent(orgId)}`,
        {},
      );
      await loadDetail();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to start run');
    } finally {
      setBusy(false);
    }
  }, [orgId, selectedId, loadDetail]);

  const addPrompt = useCallback(
    async (prompt: string) => {
      if (!selectedId || prompt.trim().length < 3) return;
      setBusy(true);
      setError(null);
      try {
        await apiPost(`/api/ai-visibility/configs/${selectedId}/prompts`, {
          orgId,
          prompts: [{ prompt: prompt.trim() }],
        });
        await loadDetail();
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to add prompt');
      } finally {
        setBusy(false);
      }
    },
    [orgId, selectedId, loadDetail],
  );

  const addCompetitor = useCallback(
    async (name: string, domain: string) => {
      if (!selectedId || name.trim().length < 2) return;
      setBusy(true);
      setError(null);
      try {
        await apiPost(`/api/ai-visibility/configs/${selectedId}/competitors`, {
          orgId,
          name: name.trim(),
          domain: domain.trim() || null,
        });
        await loadDetail();
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to add competitor');
      } finally {
        setBusy(false);
      }
    },
    [orgId, selectedId, loadDetail],
  );

  const createConfig = useCallback(
    async (form: {
      name: string;
      targetBrand: string;
      targetDomain: string;
      engines: string[];
      frequency: string;
    }) => {
      setBusy(true);
      setError(null);
      try {
        const data = await apiPost<{ config: AiConfig }>('/api/ai-visibility/configs', {
          orgId,
          projectId: projectId ?? orgId,
          ...form,
        });
        await loadConfigs();
        setSelectedId(data.config.id);
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to create configuration');
      } finally {
        setBusy(false);
      }
    },
    [orgId, projectId, loadConfigs],
  );

  const testProvider = useCallback(
    async (id: string) => {
      setBusy(true);
      setError(null);
      try {
        await apiPost(`/api/ai/providers/${id}/test?orgId=${encodeURIComponent(orgId)}`, {});
        await loadProviders();
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Provider test failed');
      } finally {
        setBusy(false);
      }
    },
    [orgId, loadProviders],
  );

  const addProvider = useCallback(
    async (form: { provider: string; label: string; apiKey: string }) => {
      setBusy(true);
      setError(null);
      try {
        await apiPost('/api/ai/providers', form);
        await loadProviders();
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to add provider');
      } finally {
        setBusy(false);
      }
    },
    [loadProviders],
  );

  const removeProvider = useCallback(
    async (id: string) => {
      setBusy(true);
      setError(null);
      try {
        await apiDelete(`/api/ai/providers/${id}?orgId=${encodeURIComponent(orgId)}`);
        await loadProviders();
      } catch (err) {
        setError(err instanceof ApiClientError ? err.message : 'Failed to remove provider');
      } finally {
        setBusy(false);
      }
    },
    [orgId, loadProviders],
  );

  if (loading) return <LoadingState label="Loading AI visibility…" />;
  if (error && !configs) return <ErrorState message={error} />;

  return (
    <div>
      {error && <ErrorState message={error} />}

      <div className="mb-4 flex flex-wrap gap-2">
        {(['overview', 'prompts', 'runs', 'competitors', 'settings'] as Tab[]).map((entry) => (
          <button
            key={entry}
            type="button"
            onClick={() => setTab(entry)}
            className={`rounded-md px-3 py-1.5 text-sm font-medium capitalize ${
              tab === entry
                ? 'bg-neutral-900 text-white'
                : 'border border-neutral-200 bg-white text-neutral-700 hover:bg-neutral-50'
            }`}
          >
            {entry}
          </button>
        ))}
      </div>

      {configs && configs.length === 0 ? (
        <ConfigForm onCreate={createConfig} busy={busy} />
      ) : (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedId ?? ''}
              onChange={(event) => setSelectedId(event.target.value)}
              className="rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm"
            >
              {(configs ?? []).map((config) => (
                <option key={config.id} value={config.id}>
                  {config.name} — {config.targetDomain}
                </option>
              ))}
            </select>
            {selected && (
              <button
                type="button"
                onClick={runNow}
                disabled={busy || !selected}
                className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {busy ? 'Working…' : 'Run research now'}
              </button>
            )}
          </div>

          {tab === 'overview' && <OverviewTab overview={overview} />}
          {tab === 'prompts' && (
            <PromptsTab
              prompts={prompts}
              onAdd={addPrompt}
              busy={busy}
              onToggle={loadDetail}
              orgId={orgId}
            />
          )}
          {tab === 'runs' && <RunsTab runs={runs} />}
          {tab === 'competitors' && (
            <CompetitorsTab competitors={competitors} onAdd={addCompetitor} busy={busy} />
          )}
          {tab === 'settings' && (
            <SettingsTab
              providers={providers}
              onTest={testProvider}
              onAdd={addProvider}
              onRemove={removeProvider}
              busy={busy}
            />
          )}
        </div>
      )}
    </div>
  );
}

function ConfigForm({
  onCreate,
  busy,
}: {
  onCreate: (form: {
    name: string;
    targetBrand: string;
    targetDomain: string;
    engines: string[];
    frequency: string;
  }) => Promise<void>;
  busy: boolean;
}) {
  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [domain, setDomain] = useState('');
  const [frequency, setFrequency] = useState('weekly');
  const [engines, setEngines] = useState<string[]>(['openai']);

  return (
    <div className="rounded-lg border border-neutral-200 bg-white p-4">
      <h2 className="text-base font-semibold text-neutral-900">Create AI visibility monitoring</h2>
      <p className="mt-1 text-sm text-neutral-500">
        Add at least one AI engine provider first (Settings tab), then monitor a brand across
        prompts.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Configuration name"
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          value={brand}
          onChange={(event) => setBrand(event.target.value)}
          placeholder="Target brand"
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          value={domain}
          onChange={(event) => setDomain(event.target.value)}
          placeholder="Target domain (example.com)"
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <select
          value={frequency}
          onChange={(event) => setFrequency(event.target.value)}
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
        >
          <option value="manual">Manual</option>
          <option value="daily">Daily</option>
          <option value="weekly">Weekly</option>
        </select>
      </div>
      <div className="mt-3 flex flex-wrap gap-3">
        {ENGINES.map((engine) => (
          <label key={engine} className="flex items-center gap-1.5 text-sm text-neutral-700">
            <input
              type="checkbox"
              checked={engines.includes(engine)}
              onChange={(event) =>
                setEngines((current) =>
                  event.target.checked
                    ? [...current, engine]
                    : current.filter((entry) => entry !== engine),
                )
              }
            />
            {engine}
          </label>
        ))}
      </div>
      <button
        type="button"
        disabled={busy || !name || !brand || !domain || engines.length === 0}
        onClick={() =>
          void onCreate({ name, targetBrand: brand, targetDomain: domain, engines, frequency })
        }
        className="mt-4 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
      >
        Create configuration
      </button>
    </div>
  );
}

function OverviewTab({ overview }: { overview: Overview | null }) {
  if (!overview) return <EmptyState title="No run data yet — start a research run." />;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div className="rounded-lg border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">Latest run</h3>
        <dl className="mt-2 space-y-1 text-sm text-neutral-600">
          <div>Runs: {overview.runsTotal}</div>
          <div>Responses: {dash(overview.responsesTotal)}</div>
          <div>Brand mentions: {overview.brandMentions}</div>
          <div>
            Citations: {overview.citationsTotal} ({overview.targetDomainCitations} to target domain)
          </div>
          <div>
            Prompt coverage: {overview.promptCoverage.promptsMentioned}/
            {overview.promptCoverage.promptsTotal}
          </div>
        </dl>
      </div>
      <div className="rounded-lg border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">Sentiment (brand mentions)</h3>
        <dl className="mt-2 space-y-1 text-sm text-neutral-600">
          <div>Positive: {overview.sentiment.positive}</div>
          <div>Neutral: {overview.sentiment.neutral}</div>
          <div>Negative: {overview.sentiment.negative}</div>
        </dl>
      </div>
      <div className="rounded-lg border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">Share of voice</h3>
        <ul className="mt-2 space-y-1 text-sm text-neutral-600">
          {overview.shareOfVoice.map((entry) => (
            <li key={entry.name}>
              {entry.name}: {entry.mentions} mentions ({entry.sharePercent}%)
            </li>
          ))}
        </ul>
      </div>
      <div className="rounded-lg border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">Engine comparison</h3>
        <ul className="mt-2 space-y-1 text-sm text-neutral-600">
          {overview.engineComparison.map((engine) => (
            <li key={engine.engine}>
              {engine.engine}: {engine.responses} responses, {engine.brandMentions} mentions,{' '}
              {engine.citations} citations
            </li>
          ))}
        </ul>
      </div>
      {overview.topCitedDomains.length > 0 && (
        <div className="rounded-lg border border-neutral-200 bg-white p-4 sm:col-span-2">
          <h3 className="text-sm font-semibold text-neutral-900">Top cited domains</h3>
          <ul className="mt-2 space-y-1 text-sm text-neutral-600">
            {overview.topCitedDomains.map((entry) => (
              <li key={entry.domain}>
                {entry.domain} ({entry.count})
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function PromptsTab({
  prompts,
  onAdd,
  onToggle,
  orgId,
  busy,
}: {
  prompts: AiPrompt[];
  onAdd: (prompt: string) => Promise<void>;
  onToggle: () => Promise<void>;
  orgId: string;
  busy: boolean;
}) {
  const [prompt, setPrompt] = useState('');
  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <input
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="e.g. best project management tools for small teams"
          className="flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <button
          type="button"
          disabled={busy || prompt.trim().length < 3}
          onClick={() => {
            void onAdd(prompt).then(() => setPrompt(''));
          }}
          className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Add prompt
        </button>
      </div>
      {prompts.length === 0 ? (
        <EmptyState title="No prompts yet." />
      ) : (
        <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
          {prompts.map((entry) => (
            <li
              key={entry.id}
              className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
            >
              <span className="text-neutral-800">{entry.prompt}</span>
              <span className="flex items-center gap-2 text-xs text-neutral-500">
                {entry.category}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    void apiPatch(`/api/ai-visibility/prompts/${entry.id}`, {
                      orgId,
                      status: entry.status === 'active' ? 'paused' : 'active',
                    }).then(() => onToggle());
                  }}
                  className="rounded border border-neutral-200 px-2 py-0.5 hover:bg-neutral-50"
                >
                  {entry.status}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function RunsTab({ runs }: { runs: AiRun[] }) {
  if (runs.length === 0) return <EmptyState title="No runs yet." />;
  return (
    <div className="overflow-x-auto rounded-lg border border-neutral-200 bg-white">
      <table className="min-w-full text-sm">
        <thead className="bg-neutral-50 text-left text-xs tracking-wide text-neutral-500 uppercase">
          <tr>
            <th className="px-4 py-2">Created</th>
            <th className="px-4 py-2">Type</th>
            <th className="px-4 py-2">Status</th>
            <th className="px-4 py-2">Responses</th>
            <th className="px-4 py-2">Mentions</th>
            <th className="px-4 py-2">Citations</th>
            <th className="px-4 py-2">Tokens</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-100">
          {runs.map((run) => (
            <tr key={run.id}>
              <td className="px-4 py-2 text-neutral-600">
                {new Date(run.createdAt * 1000).toLocaleString()}
              </td>
              <td className="px-4 py-2">{run.runType}</td>
              <td className="px-4 py-2">{run.status}</td>
              <td className="px-4 py-2">
                {run.responsesTotal}
                {run.responsesFailed > 0 ? ` (${run.responsesFailed} failed)` : ''}
              </td>
              <td className="px-4 py-2">{run.mentionsTotal}</td>
              <td className="px-4 py-2">{run.citationsTotal}</td>
              <td className="px-4 py-2">
                {run.tokensIn}/{run.tokensOut}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CompetitorsTab({
  competitors,
  onAdd,
  busy,
}: {
  competitors: AiCompetitor[];
  onAdd: (name: string, domain: string) => Promise<void>;
  busy: boolean;
}) {
  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Competitor brand"
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <input
          value={domain}
          onChange={(event) => setDomain(event.target.value)}
          placeholder="Domain (optional)"
          className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
        />
        <button
          type="button"
          disabled={busy || name.trim().length < 2}
          onClick={() => {
            void onAdd(name, domain).then(() => {
              setName('');
              setDomain('');
            });
          }}
          className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          Add competitor
        </button>
      </div>
      {competitors.length === 0 ? (
        <EmptyState title="No competitors tracked." />
      ) : (
        <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
          {competitors.map((competitor) => (
            <li key={competitor.id} className="px-4 py-3 text-sm">
              {competitor.name}
              {competitor.domain ? (
                <span className="text-neutral-500"> — {competitor.domain}</span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SettingsTab({
  providers,
  onTest,
  onAdd,
  onRemove,
  busy,
}: {
  providers: AiProviderView[];
  onTest: (id: string) => Promise<void>;
  onAdd: (form: { provider: string; label: string; apiKey: string }) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  busy: boolean;
}) {
  const [provider, setProvider] = useState('openai');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-neutral-200 bg-white p-4">
        <h3 className="text-sm font-semibold text-neutral-900">AI engines (organization-wide)</h3>
        <p className="mt-1 text-sm text-neutral-500">
          API keys are encrypted at rest and never shown again — only a masked preview.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <select
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
          >
            {ENGINES.map((engine) => (
              <option key={engine} value={engine}>
                {engine}
              </option>
            ))}
          </select>
          <input
            value={label}
            onChange={(event) => setLabel(event.target.value)}
            placeholder="Label"
            className="rounded-md border border-neutral-300 px-3 py-2 text-sm"
          />
          <input
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            placeholder="API key"
            type="password"
            className="min-w-48 flex-1 rounded-md border border-neutral-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            disabled={busy || !label || apiKey.length < 8}
            onClick={() => {
              void onAdd({ provider, label, apiKey }).then(() => {
                setLabel('');
                setApiKey('');
              });
            }}
            className="rounded-md bg-neutral-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            Add engine
          </button>
        </div>
      </div>
      {providers.length === 0 ? (
        <EmptyState title="No AI engines configured yet." />
      ) : (
        <ul className="divide-y divide-neutral-100 rounded-lg border border-neutral-200 bg-white">
          {providers.map((entry) => (
            <li
              key={entry.id}
              className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
            >
              <span>
                {entry.provider} — {entry.label}{' '}
                <span className="text-neutral-500">({entry.keyPreview})</span>
              </span>
              <span className="flex items-center gap-2 text-xs">
                {entry.lastTestStatus && (
                  <span
                    className={
                      entry.lastTestStatus === 'success' ? 'text-green-700' : 'text-red-700'
                    }
                  >
                    {entry.lastTestStatus}
                  </span>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onTest(entry.id)}
                  className="rounded border border-neutral-200 px-2 py-0.5 hover:bg-neutral-50"
                >
                  Test
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onRemove(entry.id)}
                  className="rounded border border-neutral-200 px-2 py-0.5 text-red-700 hover:bg-neutral-50"
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

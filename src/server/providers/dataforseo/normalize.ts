import { apiEnvelopeSchema, type ApiEnvelope, type TaskRaw } from './schemas';
import {
  ProviderError,
  type KeywordMetricsInput,
  type KeywordSuggestionsInput,
  type MonthlySearchVolume,
  type NormalizedKeywordResult,
  type NormalizedSerpResult,
  type SerpItem,
  type SerpResearchInput,
} from '../types';

/**
 * Maps DataForSEO responses to normalized domain models.
 * Missing provider values stay null; nothing is coerced to zero.
 */

export function classifyStatusCode(statusCode: number, message: string): ProviderError {
  const provider = `DataForSEO error ${statusCode}: ${message}`;
  switch (statusCode) {
    case 40001:
    case 40103:
      return new ProviderError('INVALID_CREDENTIALS', provider, false);
    case 40002:
      return new ProviderError('INSUFFICIENT_BALANCE', provider, false);
    case 40000:
      return new ProviderError('INVALID_REQUEST', provider, false);
    case 40006:
      return new ProviderError('RATE_LIMITED', provider, true);
    case 50000:
      return new ProviderError('PROVIDER_UNAVAILABLE', provider, true);
    default:
      return new ProviderError('UNKNOWN_PROVIDER_ERROR', provider, statusCode >= 500);
  }
}

export function classifyHttp(httpStatus: number, body: string): ProviderError {
  if (httpStatus === 401) {
    return new ProviderError(
      'INVALID_CREDENTIALS',
      'DataForSEO rejected the credentials',
      false,
      401,
    );
  }
  if (httpStatus === 402) {
    return new ProviderError(
      'INSUFFICIENT_BALANCE',
      'DataForSEO account balance is exhausted',
      false,
      402,
    );
  }
  if (httpStatus === 429) {
    return new ProviderError('RATE_LIMITED', 'DataForSEO rate limit exceeded', true, 429);
  }
  if (httpStatus >= 500) {
    return new ProviderError(
      'PROVIDER_UNAVAILABLE',
      `DataForSEO server error ${httpStatus}`,
      true,
      httpStatus,
    );
  }
  if (httpStatus >= 400) {
    return new ProviderError(
      'INVALID_REQUEST',
      `DataForSEO rejected the request (${httpStatus}): ${body.slice(0, 200)}`,
      false,
      httpStatus,
    );
  }
  return new ProviderError(
    'UNKNOWN_PROVIDER_ERROR',
    `Unexpected DataForSEO response (${httpStatus})`,
    false,
    httpStatus,
  );
}

function isoToEpoch(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : Math.floor(ms / 1000);
}

function normalizeMonthlySearches(
  raw: { year: number; month: number; search_volume?: number | null }[] | null | undefined,
): MonthlySearchVolume[] | null {
  if (!raw) return null;
  return raw.map((m) => ({
    year: m.year,
    month: m.month,
    searchVolume: m.search_volume ?? null,
  }));
}

export interface NormalizeKeywordOptions {
  provider: string;
  retrievedAt: number;
  defaultLocationCode: number;
  defaultLanguageCode: string;
}

export function normalizeKeywordItem(
  item: Record<string, unknown>,
  options: NormalizeKeywordOptions,
): NormalizedKeywordResult {
  const info = (item.keyword_info ?? {}) as Record<string, unknown>;
  const properties = (item.keyword_properties ?? {}) as Record<string, unknown>;
  const intent = (item.search_intent_info ?? {}) as Record<string, unknown>;

  const competitionNumber = numOrNull(info.competition) ?? numOrNull(item.competition);
  const monthlySearches = normalizeMonthlySearches(
    (info.monthly_searches ?? item.monthly_searches) as
      { year: number; month: number; search_volume?: number | null }[] | null | undefined,
  );

  const lastUpdated =
    isoToEpoch(properties.last_updated_time as string | null | undefined) ??
    isoToEpoch(intent.last_updated_time as string | null | undefined);

  const language = item.language_code;
  const location = item.location_code;

  return {
    keyword: String(item.keyword),
    locationCode: typeof location === 'number' ? location : options.defaultLocationCode,
    languageCode:
      language === undefined || language === null ? options.defaultLanguageCode : String(language),
    searchVolume: numOrNull(info.search_volume) ?? numOrNull(item.search_volume),
    cpc:
      numOrNull(info.cpc) !== null
        ? String(numOrNull(info.cpc))
        : numOrNull(item.cpc) !== null
          ? String(numOrNull(item.cpc))
          : null,
    cpcCurrency: (numOrNull(info.cpc) ?? numOrNull(item.cpc)) !== null ? 'USD' : null,
    competition: competitionNumber === null ? null : String(competitionNumber),
    competitionLevel: strOrNull(info.competition_level) ?? strOrNull(item.competition_level),
    searchIntent: strOrNull(intent.main_intent),
    monthlySearches,
    keywordDifficulty: numOrNull(properties.keyword_difficulty),
    provider: options.provider,
    providerUpdatedAt: lastUpdated,
    retrievedAt: options.retrievedAt,
  };
}

function numOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function strOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function normalizeSerpResult(
  result: Record<string, unknown>,
  input: SerpResearchInput,
  provider: string,
  retrievedAt: number,
): NormalizedSerpResult {
  const rawItems = (result.items ?? []) as Record<string, unknown>[];
  const items: SerpItem[] = rawItems.map((raw, index) => ({
    position: numOrNull(raw.rank_absolute) ?? numOrNull(raw.rank_group) ?? index + 1,
    type: strOrNull(raw.type) ?? 'unknown',
    title: strOrNull(raw.title),
    url: strOrNull(raw.url),
    domain: strOrNull(raw.domain) ?? strOrNull(raw.main_domain),
    description: strOrNull(raw.description),
    displayedUrl: strOrNull(raw.displayed_url),
    breadcrumb: strOrNull(raw.breadcrumb),
    additionalData: null,
  }));

  return {
    keyword: strOrNull(result.keyword) ?? input.keyword,
    locationCode: numOrNull(result.location_code) ?? input.locationCode,
    languageCode: String(result.language_code ?? input.languageCode),
    device: strOrNull(result.device) ?? input.device,
    retrievedAt,
    totalResults: numOrNull(result.se_results_count),
    providerUpdatedAt: isoToEpoch(result.datetime as string | null | undefined),
    items,
  };
}

export interface TaskOutcome {
  envelope: ApiEnvelope;
  task: TaskRaw;
  result: Record<string, unknown>[];
}

/** Validates the envelope + first task, mapping provider errors. */
export function extractTaskResult(json: unknown): TaskOutcome {
  const parsed = safeEnvelope(json);
  const topStatus = parsed.status_code ?? 0;
  if (topStatus !== 20000 && topStatus !== 20100) {
    throw classifyStatusCode(topStatus, parsed.status_message ?? '');
  }
  const tasks = parsed.tasks ?? [];
  if (tasks.length === 0) {
    throw new ProviderError('NO_RESULTS', 'DataForSEO returned no tasks', false);
  }
  const task = tasks[0]!;
  const taskStatus = task.status_code ?? 0;
  if (taskStatus !== 20000 && taskStatus !== 20100) {
    throw classifyStatusCode(taskStatus, task.status_message ?? '');
  }
  const result = (task.result ?? []) as Record<string, unknown>[];
  if (result.length === 0) {
    throw new ProviderError('NO_RESULTS', 'DataForSEO returned an empty result set', false);
  }
  return { envelope: parsed, task, result };
}

function safeEnvelope(json: unknown): ApiEnvelope {
  const parsed = apiEnvelopeSchema.safeParse(json);
  if (!parsed.success) {
    throw new ProviderError(
      'UNKNOWN_PROVIDER_ERROR',
      'DataForSEO returned a malformed response',
      false,
    );
  }
  return parsed.data;
}

export function suggestionsRequest(input: KeywordSuggestionsInput): Record<string, unknown> {
  return {
    keyword: input.keyword,
    location_code: input.locationCode,
    language_code: input.languageCode,
    limit: input.limit,
    offset: input.offset,
    include_seed_keyword: input.includeSeedKeyword,
    include_serp_info: input.includeSerpInfo,
  };
}

export function metricsRequest(input: KeywordMetricsInput): Record<string, unknown> {
  return {
    keywords: input.keywords,
    location_code: input.locationCode,
    language_code: input.languageCode,
    include_serp_info: input.includeSerpInfo,
    include_monthly_searches: input.includeMonthlySearches,
  };
}

export function serpRequest(input: SerpResearchInput): Record<string, unknown> {
  return {
    keyword: input.keyword,
    location_code: input.locationCode,
    language_code: input.languageCode,
    device: input.device,
    depth: input.depth,
  };
}

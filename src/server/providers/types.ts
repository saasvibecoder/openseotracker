/**
 * Provider abstraction for keyword research (Phase 2).
 *
 * The domain depends only on these normalized models and the
 * `KeywordResearchProvider` interface — never on raw provider payloads.
 * Missing provider metrics stay `null` (never coerced to zero).
 */

export type ProviderErrorCode =
  | 'INVALID_CREDENTIALS'
  | 'INSUFFICIENT_BALANCE'
  | 'RATE_LIMITED'
  | 'INVALID_REQUEST'
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_TIMEOUT'
  | 'NO_RESULTS'
  | 'UNKNOWN_PROVIDER_ERROR';

export class ProviderError extends Error {
  constructor(
    public readonly code: ProviderErrorCode,
    message: string,
    public readonly retryable: boolean = false,
    public readonly httpStatus?: number,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export interface MonthlySearchVolume {
  year: number;
  month: number;
  searchVolume: number | null;
}

export interface NormalizedKeywordResult {
  keyword: string;
  locationCode: number;
  languageCode: string;
  searchVolume: number | null;
  /** Cost-per-click as a decimal string plus its ISO currency code. */
  cpc: string | null;
  cpcCurrency: string | null;
  /** Paid-competition index (0..1) or a provider level label. */
  competition: string | null;
  competitionLevel: string | null;
  searchIntent: string | null;
  monthlySearches: MonthlySearchVolume[] | null;
  /** Only set when obtained from a documented provider source. */
  keywordDifficulty: number | null;
  provider: string;
  providerUpdatedAt: number | null;
  retrievedAt: number;
}

export interface SerpItem {
  position: number;
  type: string;
  title: string | null;
  url: string | null;
  domain: string | null;
  description: string | null;
  displayedUrl: string | null;
  breadcrumb: string | null;
  additionalData: Record<string, unknown> | null;
}

export interface NormalizedSerpResult {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: string;
  retrievedAt: number;
  totalResults: number | null;
  providerUpdatedAt: number | null;
  items: SerpItem[];
}

export interface KeywordSuggestionsInput {
  keyword: string;
  locationCode: number;
  languageCode: string;
  limit: number;
  offset: number;
  includeSeedKeyword: boolean;
  includeSerpInfo: boolean;
}

export interface KeywordMetricsInput {
  keywords: string[];
  locationCode: number;
  languageCode: string;
  includeSerpInfo: boolean;
  includeMonthlySearches: boolean;
}

export interface SerpResearchInput {
  keyword: string;
  locationCode: number;
  languageCode: string;
  device: 'desktop' | 'mobile';
  depth: number;
}

export interface ProviderConnectionResult {
  ok: boolean;
  provider: string;
  errorCode: ProviderErrorCode | null;
  message: string;
  durationMs: number;
}

/** Provider-reported usage metadata for the last completed call. */
export interface ProviderUsageInfo {
  endpoint: string;
  /** Provider-reported cost. `null` when the provider did not report one. */
  cost: number | null;
  /** ISO currency code of the reported cost (DataForSEO bills in USD). */
  currency: string;
  durationMs: number;
}

export interface KeywordResearchProvider {
  readonly name: string;
  /** Optional hook: provider-reported usage metadata for the last call. */
  takeLastUsage?(): ProviderUsageInfo | null;
  getSuggestions(input: KeywordSuggestionsInput): Promise<NormalizedKeywordResult[]>;
  getMetrics(input: KeywordMetricsInput): Promise<NormalizedKeywordResult[]>;
  getSerp(input: SerpResearchInput): Promise<NormalizedSerpResult>;
  validateConnection(): Promise<ProviderConnectionResult>;
}

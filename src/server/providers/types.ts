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

// ---------------------------------------------------------------------------
// Competitor analysis (Phase 4) — DataForSEO Labs
// ---------------------------------------------------------------------------

/** Full organic/paid ranking-position distribution buckets (Labs endpoints). */
export interface ProviderPositionDistribution {
  pos1: number | null;
  pos2to3: number | null;
  pos4to10: number | null;
  pos11to20: number | null;
  pos21to30: number | null;
  pos31to40: number | null;
  pos41to51: number | null;
  pos51to60: number | null;
  pos61to70: number | null;
  pos71to80: number | null;
  pos81to90: number | null;
  pos91to100: number | null;
}

/** Domain-level organic/paid metrics as reported by DataForSEO Labs. */
export interface ProviderDomainMetrics {
  organicKeywordCount: number | null;
  /** Provider "etv" — estimated organic traffic value, NOT real visits. */
  organicEstimatedTraffic: number | null;
  organicDistribution: ProviderPositionDistribution | null;
  paidKeywordCount: number | null;
  paidEstimatedTraffic: number | null;
  paidTrafficCost: number | null;
}

export interface CompetitorDiscoveryInput {
  targetDomain: string;
  locationCode: number;
  languageCode: string;
  limit: number;
  excludeDomains?: string[];
}

export interface NormalizedCompetitor {
  domain: string;
  metrics: ProviderDomainMetrics | null;
  retrievedAt: number;
}

export interface RankedKeywordsInput {
  targetDomain: string;
  locationCode: number;
  languageCode: string;
  limit: number;
  offset: number;
  /** Only return keywords ranking at or above this position (1-based). */
  maxRank?: number;
  minSearchVolume?: number;
}

export interface NormalizedRankedKeyword {
  keyword: string;
  position: number | null;
  rankingUrl: string | null;
  searchVolume: number | null;
  cpc: number | null;
  competition: number | null;
  competitionLevel: string | null;
  searchIntent: string | null;
  estimatedTraffic: number | null;
  retrievedAt: number;
}

export interface DomainIntersectionInput {
  targetDomain: string;
  competitorDomain: string;
  locationCode: number;
  languageCode: string;
  limit: number;
  offset: number;
}

export interface NormalizedIntersectionKeyword {
  keyword: string;
  targetPosition: number | null;
  targetUrl: string | null;
  competitorPosition: number | null;
  competitorUrl: string | null;
  searchVolume: number | null;
  cpc: number | null;
  searchIntent: string | null;
  retrievedAt: number;
}

export interface DomainOverviewInput {
  targetDomain: string;
  locationCode: number;
  languageCode: string;
}

export interface NormalizedDomainOverview {
  metrics: ProviderDomainMetrics | null;
  retrievedAt: number;
}

export interface NormalizedHistoricalOverviewPoint {
  year: number;
  month: number;
  metrics: ProviderDomainMetrics | null;
}

export interface SerpCompetitorsInput {
  keyword: string;
  locationCode: number;
  languageCode: string;
  limit: number;
}

/**
 * Competitor analysis provider surface (DataForSEO Labs). Separate from
 * `KeywordResearchProvider` but implemented by the same adapter and sharing
 * its HTTP client, auth, retries and usage tracking.
 */
export interface CompetitorAnalysisProvider {
  readonly name: string;
  takeLastUsage?(): ProviderUsageInfo | null;
  discoverCompetitors(input: CompetitorDiscoveryInput): Promise<NormalizedCompetitor[]>;
  getRankedKeywords(input: RankedKeywordsInput): Promise<NormalizedRankedKeyword[]>;
  getDomainIntersection(input: DomainIntersectionInput): Promise<NormalizedIntersectionKeyword[]>;
  getDomainRankOverview(input: DomainOverviewInput): Promise<NormalizedDomainOverview>;
  getHistoricalRankOverview(
    input: DomainOverviewInput,
  ): Promise<NormalizedHistoricalOverviewPoint[]>;
  getSerpCompetitors(input: SerpCompetitorsInput): Promise<NormalizedCompetitor[]>;
}

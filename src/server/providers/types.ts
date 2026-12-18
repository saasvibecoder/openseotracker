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
  | 'AI_UNAUTHORIZED'
  | 'AI_RATE_LIMITED'
  | 'AI_TIMEOUT'
  | 'AI_UNAVAILABLE'
  | 'AI_BAD_REQUEST'
  | 'AI_UNKNOWN'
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
// Backlinks provider (Phase 6) — DataForSEO Backlinks API
// ---------------------------------------------------------------------------

export type BacklinkStatusType = 'all' | 'live' | 'lost';
export type TimeseriesGroupRange = 'day' | 'week' | 'month';

export interface BacklinkSummaryInput {
  target: string;
  includeSubdomains?: boolean;
  includeIndirectLinks?: boolean;
  backlinkStatusType?: BacklinkStatusType;
  excludeInternalBacklinks?: boolean;
}

/** All numeric metrics are null when the provider did not return them. */
export interface NormalizedBacklinkSummary {
  target: string;
  backlinks: number | null;
  referringDomains: number | null;
  referringMainDomains: number | null;
  referringPages: number | null;
  referringIps: number | null;
  referringSubnets: number | null;
  dofollowBacklinks: number | null;
  nofollowBacklinks: number | null;
  brokenBacklinks: number | null;
  brokenPages: number | null;
  newBacklinks: number | null;
  lostBacklinks: number | null;
  newReferringDomains: number | null;
  lostReferringDomains: number | null;
  backlinkRank: number | null;
  backlinkSpamScore: number | null;
  targetSpamScore: number | null;
  linkTypes: Record<string, number>;
  linkFlags: Record<string, number>;
  tldDistribution: Record<string, number>;
  platformTypes: Record<string, number>;
  semanticLocations: Record<string, number>;
  crawledPages: number | null;
}

export interface BacklinkRecordsInput {
  target: string;
  limit?: number;
  offset?: number;
  backlinkStatusType?: BacklinkStatusType;
  includeSubdomains?: boolean;
  includeIndirectLinks?: boolean;
  excludeInternalBacklinks?: boolean;
  /** 'new' or 'lost' restrict the listing to those links. */
  statusFilter?: 'new' | 'lost';
  /** Provider filter: only links whose target matches `domain`. */
  targetDomainFilter?: string;
}

export interface NormalizedBacklinkRecord {
  sourceUrl: string;
  sourceDomain: string;
  targetUrl: string;
  anchorText: string | null;
  linkType: string | null;
  linkAttributes: Record<string, unknown> | null;
  dofollow: boolean | null;
  backlinkRank: number | null;
  pageFromRank: number | null;
  domainFromRank: number | null;
  spamScore: number | null;
  semanticLocation: string | null;
  isNew: boolean | null;
  isLost: boolean | null;
  isBroken: boolean | null;
  firstSeen: string | null;
  lastSeen: string | null;
  raw: Record<string, unknown>;
}

export interface NormalizedBacklinkPage {
  target: string;
  total: number | null;
  nextOffset: number | null;
  items: NormalizedBacklinkRecord[];
}

export interface ReferringDomainsInput {
  target: string;
  limit?: number;
  offset?: number;
  backlinkStatusType?: BacklinkStatusType;
  includeSubdomains?: boolean;
  excludeInternalBacklinks?: boolean;
}

export interface NormalizedReferringDomain {
  domain: string;
  normalizedDomain: string;
  domainRank: number | null;
  backlinksCount: number | null;
  referringPagesCount: number | null;
  dofollowCount: number | null;
  nofollowCount: number | null;
  spamScore: number | null;
  country: string | null;
  tld: string | null;
  platformType: string | null;
  firstSeen: string | null;
  lastSeen: string | null;
  raw: Record<string, unknown>;
}

export interface NormalizedReferringDomainPage {
  target: string;
  total: number | null;
  nextOffset: number | null;
  items: NormalizedReferringDomain[];
}

export interface AnchorTextsInput {
  target: string;
  limit?: number;
  offset?: number;
  backlinkStatusType?: BacklinkStatusType;
  includeSubdomains?: boolean;
}

export interface NormalizedAnchor {
  anchorText: string;
  backlinksCount: number | null;
  referringDomainsCount: number | null;
  referringPagesCount: number | null;
  dofollowCount: number | null;
  nofollowCount: number | null;
  firstSeen: string | null;
  lastSeen: string | null;
  rank: number | null;
  raw: Record<string, unknown>;
}

export interface NormalizedAnchorPage {
  target: string;
  total: number | null;
  nextOffset: number | null;
  items: NormalizedAnchor[];
}

export interface BacklinkCompetitorsInput {
  target: string;
  limit?: number;
}

export interface NormalizedBacklinkCompetitor {
  domain: string;
  normalizedDomain: string;
  competitorRank: number | null;
  intersectingReferringDomains: number | null;
  backlinks: number | null;
  providerDataDate: string | null;
  raw: Record<string, unknown>;
}

export interface DomainIntersectionInput {
  /** Ordered targets; index 0 is conventionally the analyzed target. */
  targets: string[];
  limit?: number;
  excludeTargets?: string[];
  includeSubdomains?: boolean;
  excludeInternalBacklinks?: boolean;
}

export interface NormalizedDomainIntersectionItem {
  domain: string;
  normalizedDomain: string;
  domainRank: number | null;
  /** Backlink counts per 1-based target index, e.g. { "1": 12, "2": 3 }. */
  targetBacklinkCounts: Record<string, number>;
  firstSeen: string | null;
  lastSeen: string | null;
  raw: Record<string, unknown>;
}

export interface PageIntersectionInput {
  /** Target pages/domains to compare against (competitors). */
  targets: string[];
  limit?: number;
  includeSubdomains?: boolean;
  excludeInternalBacklinks?: boolean;
}

export interface NormalizedPageIntersectionItem {
  domain: string;
  normalizedDomain: string;
  sourceUrl: string | null;
  /** Backlink detail per 1-based target index. */
  targetLinks: Record<
    string,
    { targetUrl: string | null; anchorText: string | null; dofollow: boolean | null }
  >;
  domainRank: number | null;
  pageFromRank: number | null;
  spamScore: number | null;
  firstSeen: string | null;
  lastSeen: string | null;
  raw: Record<string, unknown>;
}

export interface BacklinkTimeseriesInput {
  target: string;
  dateFrom: string;
  dateTo: string;
  groupRange: TimeseriesGroupRange;
}

export interface NormalizedTimeseriesPoint {
  date: string;
  backlinks: number | null;
  referringDomains: number | null;
  raw: Record<string, unknown>;
}

export interface NormalizedNewLostPoint {
  date: string;
  newBacklinks: number | null;
  lostBacklinks: number | null;
  newReferringDomains: number | null;
  lostReferringDomains: number | null;
  raw: Record<string, unknown>;
}

/**
 * Backlinks provider surface (DataForSEO Backlinks API v3).
 * Implemented by the same DataForSEOProvider used for keyword research.
 */
export interface BacklinksProvider {
  readonly name: string;
  takeLastUsage?(): ProviderUsageInfo | null;
  getBacklinkSummary(input: BacklinkSummaryInput): Promise<NormalizedBacklinkSummary>;
  getBacklinks(input: BacklinkRecordsInput): Promise<NormalizedBacklinkPage>;
  getReferringDomains(input: ReferringDomainsInput): Promise<NormalizedReferringDomainPage>;
  getAnchorTexts(input: AnchorTextsInput): Promise<NormalizedAnchorPage>;
  discoverBacklinkCompetitors(
    input: BacklinkCompetitorsInput,
  ): Promise<NormalizedBacklinkCompetitor[]>;
  getDomainIntersection(
    input: DomainIntersectionInput,
  ): Promise<NormalizedDomainIntersectionItem[]>;
  getPageIntersection(input: PageIntersectionInput): Promise<NormalizedPageIntersectionItem[]>;
  getBacklinkTimeseries(input: BacklinkTimeseriesInput): Promise<NormalizedTimeseriesPoint[]>;
  getNewLostBacklinkTimeseries(input: BacklinkTimeseriesInput): Promise<NormalizedNewLostPoint[]>;
}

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

export interface LabsDomainIntersectionInput {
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
  getLabsDomainIntersection(
    input: LabsDomainIntersectionInput,
  ): Promise<NormalizedIntersectionKeyword[]>;
  getDomainRankOverview(input: DomainOverviewInput): Promise<NormalizedDomainOverview>;
  getHistoricalRankOverview(
    input: DomainOverviewInput,
  ): Promise<NormalizedHistoricalOverviewPoint[]>;
  getSerpCompetitors(input: SerpCompetitorsInput): Promise<NormalizedCompetitor[]>;
}

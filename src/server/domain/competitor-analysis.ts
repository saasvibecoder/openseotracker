/**
 * Competitor analysis domain logic (Phase 4).
 *
 * Pure functions: keyword identity, gap classification, overlap metrics and
 * the documented opportunity scoring model (Doc/COMPETITOR-ANALYSIS.md).
 * Missing metrics are tracked, never silently zeroed.
 */

/** Canonical keyword identity: trimmed, whitespace-collapsed, lowercased. */
export function canonicalKeyword(keyword: string): string {
  return keyword.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Approximate registrable root domain: strips subdomains, keeping the last
 * two labels, plus common two-part public suffixes (co.uk, com.au, …).
 */
const TWO_PART_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'co.jp',
  'co.in',
  'com.au',
  'co.nz',
  'com.br',
  'com.mx',
  'co.za',
  'com.tr',
  'com.cn',
  'com.sg',
  'com.ar',
]);

export function rootDomain(domain: string): string | null {
  const value = domain
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  if (value.length === 0 || !value.includes('.')) return null;
  const labels = value.split('.');
  if (labels.length <= 2) return value;
  const lastTwo = labels.slice(-2).join('.');
  if (TWO_PART_SUFFIXES.has(lastTwo) && labels.length >= 3) {
    return labels.slice(-3).join('.');
  }
  return lastTwo;
}

export type KeywordGapCategory = 'shared' | 'missing' | 'target_unique' | 'competitor_unique';

export interface KeywordRankObservation {
  position: number | null;
  url: string | null;
}

/**
 * Classifies a keyword for one (target, competitor) pair.
 * Both domains' observations come from the same collected dataset;
 * absence in the dataset means "no corresponding ranking".
 */
export function classifyKeywordCategory(
  target: KeywordRankObservation | null,
  competitor: KeywordRankObservation | null,
): KeywordGapCategory | null {
  if (target && competitor) return 'shared';
  if (competitor && !target) return 'missing';
  if (target && !competitor) return 'target_unique';
  return null;
}

/** Competitor position − target position; positive = target ranks better. */
export function positionDifference(
  targetPosition: number | null,
  competitorPosition: number | null,
): number | null {
  if (targetPosition === null || competitorPosition === null) return null;
  return competitorPosition - targetPosition;
}

/**
 * Keyword overlap percentage: shared keywords as a share of the union of
 * both domains' keyword sets in the collected dataset. Zero denominators
 * yield null (no data), never 0%.
 */
export function overlapPercentage(
  sharedCount: number,
  targetOnlyCount: number,
  competitorOnlyCount: number,
): number | null {
  const union = sharedCount + targetOnlyCount + competitorOnlyCount;
  if (union === 0) return null;
  return (sharedCount / union) * 100;
}

/** "Relative ranking advantage": shared keywords where the target outranks the competitor. */
export function rankingAdvantage(
  sharedRows: { targetPosition: number | null; competitorPosition: number | null }[],
): { targetWins: number; competitorWins: number; ties: number } {
  let targetWins = 0;
  let competitorWins = 0;
  let ties = 0;
  for (const row of sharedRows) {
    if (row.targetPosition === null || row.competitorPosition === null) continue;
    if (row.targetPosition < row.competitorPosition) targetWins += 1;
    else if (row.targetPosition > row.competitorPosition) competitorWins += 1;
    else ties += 1;
  }
  return { targetWins, competitorWins, ties };
}

// ---------------------------------------------------------------------------
// Opportunity scoring model — version 1 (documented, reproducible)
// ---------------------------------------------------------------------------

export const OPPORTUNITY_SCORE_VERSION = 'v1';

export type OpportunityType =
  | 'missing_keyword'
  | 'weak_ranking'
  | 'competitor_advantage'
  | 'shared_improvement'
  | 'high_volume'
  | 'commercial_intent'
  | 'long_tail';

export interface OpportunityScoreInput {
  searchVolume: number | null;
  cpc: number | null;
  searchIntent: string | null;
  targetPosition: number | null;
  competitorPosition: number | null;
  competingCompetitors: number | null;
}

export interface OpportunityScoreResult {
  /** Transparent internal score 0..100. Not a Google/DataForSEO metric. */
  score: number;
  version: string;
  components: {
    volume: number | null;
    commercialIntent: number | null;
    gap: number | null;
    competition: number | null;
  };
  /** Inputs that were missing and contributed nothing (never silently zero). */
  missingInputs: string[];
  suggestedType: OpportunityType;
}

const HIGH_VOLUME_THRESHOLD = 1000;
const LONG_TAIL_MAX_WORDS = 6;

/**
 * Scoring model v1 (see Doc/COMPETITOR-ANALYSIS.md §7):
 * - volume:      up to 40 points, log-scaled; null volume contributes 0 and is flagged.
 * - intent:      15 points for commercial/transactional; 5 informational; null flagged.
 * - gap:         up to 25 points: not ranking = 25, rank > 10 = 15, rank > 3 = 8, else 0.
 * - competition: up to 20 points from the best competitor position
 *                (≤3 → 4, ≤10 → 10, ≤20 → 16, >20 or absent → 20); many competing
 *                competitors reduce it (−2 each, floor 0).
 */
export function opportunityScore(input: OpportunityScoreInput): OpportunityScoreResult {
  const missingInputs: string[] = [];
  const components: OpportunityScoreResult['components'] = {
    volume: null,
    commercialIntent: null,
    gap: null,
    competition: null,
  };

  let volumePoints = 0;
  if (input.searchVolume === null) {
    missingInputs.push('searchVolume');
  } else {
    volumePoints = Math.min(40, Math.round(Math.log10(1 + input.searchVolume) * 12));
    components.volume = volumePoints;
  }

  let intentPoints = 0;
  if (input.searchIntent === null) {
    missingInputs.push('searchIntent');
  } else {
    const intent = input.searchIntent.toLowerCase();
    if (intent === 'commercial' || intent === 'transactional') intentPoints = 15;
    else if (intent === 'navigational') intentPoints = 8;
    else if (intent === 'informational') intentPoints = 5;
    components.commercialIntent = intentPoints;
  }

  let gapPoints = 0;
  if (input.targetPosition === null) {
    gapPoints = 25;
  } else if (input.targetPosition > 10) {
    gapPoints = 15;
  } else if (input.targetPosition > 3) {
    gapPoints = 8;
  }
  components.gap = gapPoints;

  let competitionPoints = 20;
  if (input.competitorPosition !== null) {
    if (input.competitorPosition <= 3) competitionPoints = 4;
    else if (input.competitorPosition <= 10) competitionPoints = 10;
    else if (input.competitorPosition <= 20) competitionPoints = 16;
  }
  if (input.competingCompetitors === null) {
    missingInputs.push('competingCompetitors');
  } else {
    competitionPoints = Math.max(
      0,
      competitionPoints - 2 * Math.max(0, input.competingCompetitors - 1),
    );
  }
  components.competition = competitionPoints;

  const score = Math.min(100, volumePoints + intentPoints + gapPoints + competitionPoints);

  let suggestedType: OpportunityType;
  if (input.targetPosition === null) suggestedType = 'missing_keyword';
  else if (input.targetPosition > 10) suggestedType = 'weak_ranking';
  else suggestedType = 'shared_improvement';

  return { score, version: OPPORTUNITY_SCORE_VERSION, components, missingInputs, suggestedType };
}

/** Classifies extra opportunity facets from raw observation data. */
export function opportunityFacets(input: {
  searchVolume: number | null;
  searchIntent: string | null;
  keyword: string;
}): OpportunityType[] {
  const facets: OpportunityType[] = [];
  if (input.searchVolume !== null && input.searchVolume >= HIGH_VOLUME_THRESHOLD) {
    facets.push('high_volume');
  }
  const intent = input.searchIntent?.toLowerCase();
  if (intent === 'commercial' || intent === 'transactional') facets.push('commercial_intent');
  if (
    input.keyword.trim().split(/\s+/).length <= LONG_TAIL_MAX_WORDS &&
    input.searchVolume !== null &&
    input.searchVolume < 100
  ) {
    facets.push('long_tail');
  }
  return facets;
}

// ---------------------------------------------------------------------------
// Cache keys (Doc/COMPETITOR-ANALYSIS.md §8)
// ---------------------------------------------------------------------------

/** Deterministic cache identity for a provider observation. */
export function providerCacheKey(parts: {
  provider: string;
  endpoint: string;
  domain: string;
  locationCode: number;
  languageCode: string;
  extra?: Record<string, string | number | boolean | null | undefined>;
}): string {
  const extras = Object.entries(parts.extra ?? {})
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${String(v)}`)
    .join(';');
  const base = [
    'cache',
    parts.provider,
    parts.endpoint,
    parts.domain.toLowerCase(),
    String(parts.locationCode),
    parts.languageCode.toLowerCase(),
  ].join(':');
  return extras ? `${base}:${extras}` : base;
}

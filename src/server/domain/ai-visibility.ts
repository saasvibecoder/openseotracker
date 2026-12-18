/**
 * AI visibility domain logic (Phase 7, Doc/AI-INTEGRATION.md §3).
 *
 * Pure, deterministic detection over AI response text. Sentiment is a
 * documented lexicon heuristic — NOT an AI judgment and NOT a claim about
 * how any search engine ranks anything.
 */

export function normalizePrompt(prompt: string): string {
  return prompt.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function normalizeBrandName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Escapes a string for literal use inside a RegExp. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface DetectedMention {
  mentionType: 'brand' | 'competitor';
  name: string;
}

/**
 * Finds case-insensitive whole-phrase mentions of the target brand and
 * competitor names in an AI response. Order: competitors are checked first so
 * a competitor whose name contains the brand name does not shadow it.
 */
export function detectMentions(
  text: string,
  targetBrand: string,
  competitors: string[],
): DetectedMention[] {
  const lower = text.toLowerCase();
  const found: DetectedMention[] = [];
  for (const competitor of competitors) {
    const name = normalizeBrandName(competitor);
    if (name.length < 2) continue;
    if (
      new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(name)}($|[^\\p{L}\\p{N}])`, 'u').test(lower)
    ) {
      found.push({ mentionType: 'competitor', name });
    }
  }
  const brand = normalizeBrandName(targetBrand);
  if (brand.length >= 2) {
    const shadowedByCompetitor = found.some((mention) => mention.name.includes(brand));
    if (!shadowedByCompetitor) {
      const brandMatch = new RegExp(
        `(^|[^\\p{L}\\p{N}])${escapeRegExp(brand)}($|[^\\p{L}\\p{N}])`,
        'u',
      ).test(lower);
      if (brandMatch) found.push({ mentionType: 'brand', name: brand });
    }
  }
  return found;
}

const POSITIVE_TERMS = [
  'best',
  'leading',
  'top',
  'recommended',
  'excellent',
  'reliable',
  'popular',
  'trusted',
  'great',
  'strong',
  'affordable',
  'award-winning',
  'industry leader',
  'well-known',
  'highly rated',
];

const NEGATIVE_TERMS = [
  'outdated',
  'unreliable',
  'expensive',
  'poor',
  'avoid',
  'bad',
  'weak',
  'controversial',
  'deprecated',
  'discontinued',
  'lawsuit',
  'scam',
  'low quality',
];

/**
 * Lexicon-based sentiment for a mention's surrounding context (± 80 chars).
 * Positive and negative terms in the window cancel out; ties are neutral.
 * Heuristic only — documented in Doc/AI-INTEGRATION.md §3.
 */
export function classifySentiment(
  text: string,
  mentionName: string,
  windowSize = 80,
): 'positive' | 'neutral' | 'negative' {
  const lower = text.toLowerCase();
  const name = normalizeBrandName(mentionName);
  const at = lower.indexOf(name);
  const context =
    at === -1
      ? lower
      : lower.slice(
          Math.max(0, at - windowSize),
          Math.min(lower.length, at + name.length + windowSize),
        );
  let score = 0;
  for (const term of POSITIVE_TERMS) {
    if (context.includes(term)) score += 1;
  }
  for (const term of NEGATIVE_TERMS) {
    if (context.includes(term)) score -= 1;
  }
  if (score > 0) return 'positive';
  if (score < 0) return 'negative';
  return 'neutral';
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/g;

export interface DetectedCitation {
  url: string;
  normalizedDomain: string;
  isTargetDomain: boolean;
}

/** Normalizes a hostname: lowercases, strips a leading www. */
export function normalizeCitationDomain(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

export function matchesDomain(
  resultDomain: string,
  target: string,
  mode: 'exact' | 'subdomain' = 'subdomain',
): boolean {
  const result = normalizeCitationDomain(resultDomain);
  const targetDomain = normalizeCitationDomain(target);
  if (result === targetDomain) return true;
  return mode === 'subdomain' && result.endsWith(`.${targetDomain}`);
}

/**
 * Extracts unique HTTP(S) URLs cited in a response. Trailing punctuation is
 * stripped; dedup happens on the normalized URL (no fragment, no trailing
 * slash distinction).
 */
export function extractCitations(
  text: string,
  targetDomain: string,
  includeSubdomains = true,
): DetectedCitation[] {
  const seen = new Map<string, DetectedCitation>();
  for (const raw of text.match(URL_PATTERN) ?? []) {
    const cleaned = raw.replace(/[.,;:!?,]+$/, '');
    let url: URL;
    try {
      url = new URL(cleaned);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    const domain = normalizeCitationDomain(url.hostname);
    const key = `${domain}${url.pathname.replace(/\/+$/, '')}${url.search}`;
    if (seen.has(key)) continue;
    seen.set(key, {
      url: `${url.origin}${url.pathname}${url.search}`,
      normalizedDomain: domain,
      isTargetDomain: matchesDomain(
        domain,
        targetDomain,
        includeSubdomains ? 'subdomain' : 'exact',
      ),
    });
  }
  return [...seen.values()];
}

export interface ShareOfVoiceInput {
  brandMentions: number;
  competitorMentions: Array<{ name: string; mentions: number }>;
}

export interface ShareOfVoiceEntry {
  name: string;
  mentions: number;
  sharePercent: number;
}

/**
 * Share of voice: each tracked name's mentions over total mentions of all
 * tracked names (brand + competitors). No mentions anywhere → all zeros.
 */
export function shareOfVoice(input: ShareOfVoiceInput): ShareOfVoiceEntry[] {
  const entries: ShareOfVoiceEntry[] = [
    { name: 'brand', mentions: input.brandMentions, sharePercent: 0 },
    ...input.competitorMentions.map((competitor) => ({
      name: competitor.name,
      mentions: competitor.mentions,
      sharePercent: 0,
    })),
  ];
  const total = entries.reduce((sum, entry) => sum + entry.mentions, 0);
  if (total === 0) return entries;
  for (const entry of entries) {
    entry.sharePercent = Math.round((entry.mentions / total) * 1000) / 10;
  }
  return entries;
}

export interface SentimentCounts {
  positive: number;
  neutral: number;
  negative: number;
}

export function aggregateSentiment(
  sentiments: Array<'positive' | 'neutral' | 'negative'>,
): SentimentCounts {
  const counts: SentimentCounts = { positive: 0, neutral: 0, negative: 0 };
  for (const sentiment of sentiments) counts[sentiment] += 1;
  return counts;
}

export const AI_VISIBILITY_JOB_TYPE = 'ai_visibility.run';

export const AI_VISIBILITY_FREQUENCY_SECONDS: Record<'daily' | 'weekly', number> = {
  daily: 86_400,
  weekly: 604_800,
};

export function nextAiRunAt(frequency: 'daily' | 'weekly', fromSeconds: number): number {
  return fromSeconds + AI_VISIBILITY_FREQUENCY_SECONDS[frequency];
}

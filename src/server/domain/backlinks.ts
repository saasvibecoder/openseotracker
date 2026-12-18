import { createHash } from 'node:crypto';
import { normalizeDomain } from './rank-detection';

/**
 * Backlink domain logic (Phase 6).
 *
 * All rules here are transparent and documented in Doc/BACKLINK-ANALYSIS.md.
 * Nothing in this module is presented as a Google metric.
 */

export type BacklinkTargetType = 'domain' | 'subdomain' | 'page';

/**
 * Validates a user-supplied backlink target and returns the value sent to the
 * provider plus its normalized domain key. Page targets must be absolute
 * http(s) URLs; domain/subdomain targets are normalized via the shared
 * domain normalizer.
 */
export function parseBacklinkTarget(
  raw: string,
  targetType: BacklinkTargetType,
): { target: string; normalizedDomain: string } | null {
  const value = raw.trim();
  if (value.length === 0) return null;
  if (targetType === 'page') {
    try {
      const url = new URL(value);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
      const domain = normalizeDomain(url.hostname);
      return domain ? { target: url.toString(), normalizedDomain: domain } : null;
    } catch {
      return null;
    }
  }
  const domain = normalizeDomain(value);
  if (!domain) return null;
  return { target: domain, normalizedDomain: domain };
}

/** Stable identity for a backlink observation within a config. */
export function backlinkDedupKey(input: {
  sourceUrl: string;
  targetUrl: string;
  anchorText?: string | null;
  linkType?: string | null;
}): string {
  const normalizedAnchor = (input.anchorText ?? '').trim().toLowerCase();
  const linkType = (input.linkType ?? 'anchor').trim().toLowerCase();
  return createHash('sha256')
    .update(
      [
        input.sourceUrl.trim().toLowerCase(),
        input.targetUrl.trim().toLowerCase(),
        normalizedAnchor,
        linkType,
      ].join('\u0000'),
    )
    .digest('hex');
}

/** True when the text looks like a bare URL rather than descriptive anchor text. */
function looksLikeUrl(text: string): boolean {
  return /^https?:\/\//i.test(text) || /^www\./i.test(text) || /\.[a-z]{2,}(\/|$)/i.test(text);
}

export const ANCHOR_CATEGORIES = [
  'image_or_empty',
  'naked_url',
  'branded',
  'generic',
  'other',
] as const;

export type AnchorCategory = (typeof ANCHOR_CATEGORIES)[number];

const GENERIC_ANCHORS = new Set([
  'click here',
  'here',
  'read more',
  'learn more',
  'more',
  'this site',
  'this website',
  'website',
  'source',
  'link',
  'page',
  'article',
  'post',
  'blog',
  'view',
  'details',
  'info',
  'download',
]);

/**
 * Transparent anchor categorization. Only categories derivable without
 * unreliable heuristics are produced: image/empty, naked URL, branded
 * (contains the target domain name), generic (fixed phrase list), other.
 * Exact/partial match classification would require a keyword list the
 * platform does not own, so it is deliberately not attempted.
 */
export function categorizeAnchor(
  anchorText: string | null | undefined,
  normalizedTargetDomain: string,
): AnchorCategory {
  const text = (anchorText ?? '').trim();
  if (text.length === 0) return 'image_or_empty';
  const lower = text.toLowerCase();
  const domainName = normalizedTargetDomain.replace(/\.[a-z.]+$/i, '');
  if (looksLikeUrl(text)) return 'naked_url';
  if (domainName.length > 2 && lower.includes(domainName)) return 'branded';
  if (GENERIC_ANCHORS.has(lower)) return 'generic';
  return 'other';
}

/** Lowercased, whitespace-collapsed anchor text used as the snapshot key. */
export function normalizeAnchor(anchorText: string | null | undefined): string {
  const normalized = (anchorText ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  return normalized.length === 0 ? '(empty)' : normalized;
}

export type GapClassification = 'shared' | 'competitor_only' | 'target_only' | 'multi_competitor';

/** Transparent referring-domain gap classification. */
export function classifyGap(input: {
  targetLinkExists: boolean;
  linkingCompetitors: number;
}): GapClassification {
  if (input.targetLinkExists && input.linkingCompetitors > 0) return 'shared';
  if (input.targetLinkExists) return 'target_only';
  return input.linkingCompetitors > 1 ? 'multi_competitor' : 'competitor_only';
}

/**
 * Opportunity score model v1 (OpenSeoTracker prioritization metric —
 * NOT a Google or DataForSEO metric).
 *
 * Score range 0–100. Inputs are each normalized to 0..1 and combined with
 * fixed weights. Missing data is treated as neutral (0.5), never as zero.
 * Provider spam score applies a penalty (0–10 → up to 20 points off).
 *
 * Weights:
 * - competitors receiving links: 0.35 (1 → 0.33, 2 → 0.66, 3+ → 1.0)
 * - referring domain rank:       0.25 (rank/1000, rank missing → neutral)
 * - dofollow status:             0.15 (dofollow 1.0, nofollow 0.0, unknown 0.5)
 * - backlink count:              0.15 (log-scaled, 10+ → 1.0)
 * - freshness (last seen):       0.10 (within 90 days → 1.0, older → decay)
 */
export const OPPORTUNITY_SCORE_VERSION = 'v1';

export interface OpportunityScoreInput {
  linkingCompetitors: number | null;
  domainRank: number | null;
  dofollow: boolean | null;
  backlinkCount: number | null;
  lastSeenDaysAgo: number | null;
  spamScore: number | null;
}

export function scoreOpportunity(input: OpportunityScoreInput): number {
  const competitors =
    input.linkingCompetitors === null
      ? 0.5
      : input.linkingCompetitors <= 0
        ? 0
        : input.linkingCompetitors >= 3
          ? 1
          : input.linkingCompetitors === 1
            ? 0.33
            : 0.66;
  const rank = input.domainRank === null ? 0.5 : Math.min(input.domainRank / 1000, 1);
  const follow = input.dofollow === null ? 0.5 : input.dofollow ? 1 : 0;
  const count =
    input.backlinkCount === null ? 0.5 : Math.min(Math.log10(input.backlinkCount + 1) / 2, 1);
  const freshness =
    input.lastSeenDaysAgo === null
      ? 0.5
      : input.lastSeenDaysAgo <= 0
        ? 1
        : Math.max(0, 1 - input.lastSeenDaysAgo / 90);
  const spamPenalty = input.spamScore === null ? 0 : Math.min(input.spamScore / 10, 1) * 20;
  const raw = competitors * 35 + rank * 25 + follow * 15 + count * 15 + freshness * 10;
  return Math.max(0, Math.min(100, Math.round(raw - spamPenalty)));
}

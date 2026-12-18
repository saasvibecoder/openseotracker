/**
 * Rank position detection (Phase 3).
 *
 * Pure functions: normalize hostnames, match the target domain against organic
 * SERP results, and extract competitor positions from the same response.
 * Paid/non-organic result types never count as organic positions.
 */

import type { SerpItem } from '@/server/providers/types';

export type DomainMatchMode = 'exact' | 'subdomain';

/** Result types that represent organic listings. Everything else (ads, packs) is excluded. */
const ORGANIC_TYPES = new Set(['organic']);

/**
 * Normalizes a user- or provider-supplied hostname: strips scheme, path,
 * port, credentials and a leading `www.`, lowercases. Returns null when the
 * input does not contain a plausible hostname.
 */
export function normalizeDomain(input: string): string | null {
  let value = input.trim().toLowerCase();
  if (value.length === 0) return null;
  if (!value.includes('.') && !value.includes('://')) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(value)) value = `https://${value}`;
  try {
    const url = new URL(value);
    let host = url.hostname;
    host = host.replace(/^www\./, '');
    if (host.length === 0 || !host.includes('.')) return null;
    return host;
  } catch {
    return null;
  }
}

/**
 * Whether a SERP result's domain belongs to the target domain.
 * - exact: hostnames equal after normalization (www-insensitive).
 * - subdomain: additionally, any depth of subdomain under the target matches.
 */
export function matchesDomain(
  resultDomain: string | null | undefined,
  targetDomain: string,
  mode: DomainMatchMode = 'subdomain',
): boolean {
  if (!resultDomain) return false;
  const result = normalizeDomain(resultDomain);
  const target = normalizeDomain(targetDomain);
  if (!result || !target) return false;
  if (result === target) return true;
  if (mode === 'subdomain') return result.endsWith(`.${target}`);
  return false;
}

export interface RankDetection {
  found: boolean;
  /** Best (lowest) organic position of the target domain. null when not found. Never 0. */
  position: number | null;
  rankingUrl: string | null;
  rankingDomain: string | null;
}

/**
 * Finds the best organic position of the target domain within the observation
 * depth. A position is counted only for organic result types. "Not found" is
 * a confirmed absence only when the SERP data itself was valid — the caller
 * distinguishes provider errors via the snapshot `status` field.
 */
export function detectRankPosition(
  items: SerpItem[],
  targetDomain: string,
  options: {
    depth: number;
    matchMode?: DomainMatchMode;
  },
): RankDetection {
  const depth = Math.max(1, options.depth);
  const matchMode = options.matchMode ?? 'subdomain';
  let best: { position: number; item: SerpItem } | null = null;

  for (const item of items) {
    if (!ORGANIC_TYPES.has(item.type)) continue;
    if (item.position < 1 || item.position > depth) continue;
    if (!matchesDomain(item.domain, targetDomain, matchMode)) continue;
    if (best === null || item.position < best.position) best = { position: item.position, item };
  }

  if (!best) {
    return { found: false, position: null, rankingUrl: null, rankingDomain: null };
  }
  return {
    found: true,
    position: best.position,
    rankingUrl: best.item.url,
    rankingDomain: normalizeDomain(best.item.domain ?? '') ?? best.item.domain,
  };
}

export interface CompetitorObservation {
  domain: string;
  bestPosition: number;
  rankingUrl: string | null;
}

/**
 * Best organic position per non-target domain from the same SERP response —
 * no extra provider calls. Only domains that match a tracked competitor are
 * relevant; callers filter.
 */
export function extractCompetitorPositions(
  items: SerpItem[],
  targetDomain: string,
  options: { depth: number; matchMode?: DomainMatchMode },
): CompetitorObservation[] {
  const depth = Math.max(1, options.depth);
  const matchMode = options.matchMode ?? 'subdomain';
  const bestByDomain = new Map<string, { position: number; url: string | null; domain: string }>();

  for (const item of items) {
    if (!ORGANIC_TYPES.has(item.type)) continue;
    if (item.position < 1 || item.position > depth) continue;
    if (matchesDomain(item.domain, targetDomain, matchMode)) continue;
    const key = normalizeDomain(item.domain ?? '');
    if (!key) continue;
    const existing = bestByDomain.get(key);
    if (!existing || item.position < existing.position) {
      bestByDomain.set(key, { position: item.position, url: item.url, domain: key });
    }
  }

  return [...bestByDomain.values()]
    .map((v) => ({ domain: v.domain, bestPosition: v.position, rankingUrl: v.url }))
    .sort((a, b) => a.bestPosition - b.bestPosition);
}

/** Distinct non-organic result types present in the SERP (SERP features). */
export function extractSerpFeatures(items: SerpItem[]): string[] {
  return [...new Set(items.filter((i) => !ORGANIC_TYPES.has(i.type)).map((i) => i.type))];
}

/** Lower position is better; null (not found) ranks worst. */
export function positionChange(previous: number | null, current: number | null): number | null {
  if (previous === null || current === null) return null;
  return previous - current;
}

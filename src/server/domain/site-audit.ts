/**
 * Site-audit domain logic (Phase 5): deterministic URL normalization and
 * deduplication, crawl-scope decisions, path pattern matching, issue
 * fingerprints and documented severity rules.
 */

import { createHash } from 'node:crypto';

/** Tracking parameters stripped before deduplication. */
const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'gclid',
  'fbclid',
  'msclkid',
  'mc_cid',
  'mc_eid',
  'ref',
  'referrer',
]);

export const AUDIT_CATEGORIES = [
  'http_indexing',
  'metadata',
  'headings',
  'content',
  'links',
  'images',
  'performance',
] as const;
export type AuditCategory = (typeof AUDIT_CATEGORIES)[number];

export const AUDIT_SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type AuditSeverity = (typeof AUDIT_SEVERITIES)[number];

export interface NormalizedUrl {
  url: string;
  host: string;
  path: string;
}

/**
 * Deterministic URL normalization for crawl deduplication:
 * lowercase scheme/host, strip hash, strip tracking parameters, drop empty
 * query strings, resolve `..`/`.` segments (via URL), keep other query
 * parameters (faceted URLs stay distinct — dedup happens on the normalized
 * string, so two parameter orders collapse but different facets do not).
 */
export function normalizeAuditUrl(raw: string, base?: string): string | null {
  try {
    const parsed = base ? new URL(raw, base) : new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    parsed.hash = '';
    const kept = new URLSearchParams(parsed.search);
    for (const key of [...kept.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) kept.delete(key);
    }
    kept.sort();
    const query = kept.toString();
    const host = parsed.hostname.toLowerCase();
    const port =
      parsed.port && parsed.port !== '80' && parsed.port !== '443' ? `:${parsed.port}` : '';
    const path = parsed.pathname.replace(/\/{2,}/g, '/');
    return `${parsed.protocol}//${host}${port}${path === '/' ? '/' : path.replace(/\/$/, '')}${query ? `?${query}` : ''}`;
  } catch {
    return null;
  }
}

export function domainOfUrl(raw: string): string | null {
  const normalized = normalizeAuditUrl(raw);
  if (!normalized) return null;
  try {
    return new URL(normalized).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** True when `candidate` may be crawled under the audit's domain scope. */
export function isInDomainScope(
  candidateUrl: string,
  normalizedDomain: string,
  includeSubdomains: boolean,
): boolean {
  const host = domainOfUrl(candidateUrl);
  if (!host) return false;
  if (host === normalizedDomain) return true;
  return includeSubdomains && host.endsWith(`.${normalizedDomain}`);
}

/**
 * Path scope matching. Patterns are simple globs: `*` matches any character
 * sequence within a path segment sequence. An empty pattern list means "no
 * restriction" (for included) / "nothing excluded" (for excluded).
 */
export function matchesPathPattern(pathname: string, patterns: string[]): boolean {
  return patterns.some((pattern) => {
    if (!pattern) return false;
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}`).test(pathname);
  });
}

export function isPathAllowed(
  url: string,
  excludedPaths: string[],
  includedPaths: string[],
): boolean {
  let pathname: string;
  try {
    pathname = new URL(url).pathname;
  } catch {
    return false;
  }
  if (matchesPathPattern(pathname, excludedPaths)) return false;
  if (includedPaths.length > 0 && !matchesPathPattern(pathname, includedPaths)) return false;
  return true;
}

/**
 * Stable issue fingerprint: issue type + affected normalized URL. Recurring
 * issues across audits share a fingerprint; different pages never merge.
 * Audit scope is enforced by the unique (audit_id, fingerprint) index.
 */
export function issueFingerprint(issueType: string, normalizedUrl: string | null): string {
  return createHash('sha256')
    .update(`${issueType}|${normalizedUrl ?? '-'}`)
    .digest('hex')
    .slice(0, 32);
}

export function fingerprintHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

/**
 * Documented severity rules (Doc/SITE-AUDIT.md §severity). Deterministic —
 * severity is derived from issue type alone, never from AI judgment.
 *
 * critical: server errors; indexing directives blocking significant pages;
 *           redirect loops (crawl-blocking).
 * high:     broken internal links; incorrect/cross-domain canonical; 4xx pages.
 * medium:   metadata problems (title/description/canonical), heading structure,
 *           duplicate content candidates, robots-blocked URLs.
 * low:      minor improvements (long metadata, missing image dimensions,
 *           orphan/low-linked pages, missing viewport/lang declarations).
 */
export const ISSUE_SEVERITY: Record<string, AuditSeverity> = {
  server_error_5xx: 'critical',
  redirect_loop: 'critical',
  redirect_chain: 'medium',
  crawl_blocked: 'medium',
  crawl_timeout: 'medium',
  non_html_content: 'low',
  response_too_large: 'medium',
  noindex_page: 'high',
  robots_blocked_url: 'medium',
  client_error_4xx: 'high',
  broken_internal_link: 'high',
  broken_external_link: 'low',
  redirecting_internal_link: 'low',
  canonical_cross_domain: 'high',
  canonical_inaccessible: 'high',
  link_to_noncanonical: 'low',
  missing_title: 'medium',
  empty_title: 'medium',
  duplicate_title: 'medium',
  long_title: 'low',
  missing_meta_description: 'medium',
  empty_meta_description: 'medium',
  duplicate_meta_description: 'medium',
  long_meta_description: 'low',
  missing_canonical: 'medium',
  invalid_canonical: 'medium',
  missing_h1: 'medium',
  multiple_h1: 'medium',
  empty_h1: 'medium',
  skipped_heading_level: 'low',
  missing_heading_structure: 'low',
  empty_page: 'high',
  low_word_count: 'medium',
  duplicate_content_candidate: 'medium',
  missing_language_declaration: 'low',
  missing_viewport: 'low',
  invalid_html_structure: 'low',
  orphan_page: 'low',
  few_internal_links: 'low',
  image_missing_alt: 'medium',
  image_empty_alt: 'low',
  image_broken: 'high',
  image_oversized: 'low',
  image_missing_dimensions: 'low',
  slow_response: 'low',
  large_page: 'low',
};

export function severityFor(issueType: string): AuditSeverity {
  return ISSUE_SEVERITY[issueType] ?? 'medium';
}

export function categoryFor(issueType: string): AuditCategory {
  if (issueType.startsWith('image_')) return 'images';
  if (
    issueType.includes('link') ||
    issueType === 'orphan_page' ||
    issueType === 'few_internal_links' ||
    issueType === 'redirecting_internal_link'
  ) {
    return 'links';
  }
  if (
    issueType.includes('title') ||
    issueType.includes('meta_description') ||
    issueType.includes('canonical') ||
    issueType === 'missing_canonical' ||
    issueType === 'invalid_canonical'
  ) {
    return 'metadata';
  }
  if (issueType.includes('h1') || issueType.includes('heading')) return 'headings';
  if (
    issueType === 'empty_page' ||
    issueType === 'low_word_count' ||
    issueType === 'duplicate_content_candidate' ||
    issueType === 'missing_language_declaration' ||
    issueType === 'missing_viewport' ||
    issueType === 'invalid_html_structure'
  ) {
    return 'content';
  }
  if (issueType === 'slow_response' || issueType === 'large_page') return 'performance';
  return 'http_indexing';
}

/** Default heuristic thresholds — configurable, documented as heuristics. */
export const AUDIT_THRESHOLDS = {
  titleMaxLength: 60,
  metaDescriptionMaxLength: 160,
  lowWordCount: 50,
  slowResponseMs: 2000,
  largePageSize: 500_000,
  imageOversizeBytes: 500_000,
} as const;

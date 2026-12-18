/**
 * Sitemap discovery (Phase 5).
 *
 * Discovers sitemaps via robots.txt `Sitemap:` directives, /sitemap.xml,
 * /sitemap_index.xml and user-provided URLs; follows sitemap indexes with
 * loop/depth/size protection. XML is parsed defensively: entity/DOCTYPE
 * declarations are rejected before parsing (XXE/entity-expansion defense),
 * file size and nesting are bounded, and every extracted URL is
 * re-validated against the audit's domain scope. A sitemap URL is a hint,
 * not proof of indexability — validity here only means "fetchable and
 * in-scope".
 */

import { normalizeAuditUrl } from '@/server/domain/site-audit';

export const MAX_SITEMAP_BYTES = 5_000_000;
export const MAX_SITEMAP_NESTING = 3;
export const MAX_SITEMAPS_PER_AUDIT = 25;
export const MAX_URLS_PER_SITEMAP = 50_000;

export interface SitemapFetchResult {
  status: number;
  body: string | null;
  isGzip: boolean;
}

export type SitemapFetcher = (url: string) => Promise<SitemapFetchResult>;

export interface SitemapEntry {
  url: string;
  lastmod: string | null;
  source: string;
}

export interface SitemapParseOutcome {
  type: 'index' | 'urlset' | 'unknown';
  entries: SitemapEntry[];
  childSitemaps: string[];
  error?: string;
}

export interface DiscoveredSitemap {
  sitemapUrl: string;
  outcome: SitemapParseOutcome;
}

export interface SitemapDiscoveryResult {
  sitemaps: DiscoveredSitemap[];
  urls: SitemapEntry[];
  metrics: {
    sitemapFiles: number;
    urlsDiscovered: number;
    validUrls: number;
    duplicateUrls: number;
    invalidUrls: number;
    inaccessibleSitemaps: number;
  };
}

/** Defensive pre-parse checks: entity expansions and huge inputs are rejected. */
export function assertSafeXml(xml: string): void {
  if (xml.length > MAX_SITEMAP_BYTES) {
    throw new Error(`Sitemap exceeds ${MAX_SITEMAP_BYTES} bytes`);
  }
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new Error('XML entity declarations are not allowed in sitemaps');
  }
}

export function parseSitemapXml(xml: string): SitemapParseOutcome {
  assertSafeXml(xml);

  const isIndex = /<sitemapindex[\s>]/i.test(xml);
  const isUrlSet = /<urlset[\s>]/i.test(xml);
  if (!isIndex && !isUrlSet) {
    return {
      type: 'unknown',
      entries: [],
      childSitemaps: [],
      error: 'Not a sitemap (no urlset or sitemapindex root)',
    };
  }

  const entries: SitemapEntry[] = [];
  const childSitemaps: string[] = [];

  if (isIndex) {
    const sitemapTagRe = /<sitemap>([\s\S]*?)<\/sitemap>/gi;
    let match: RegExpExecArray | null;
    while (
      (match = sitemapTagRe.exec(xml)) !== null &&
      childSitemaps.length < MAX_URLS_PER_SITEMAP
    ) {
      const block = match[1] ?? '';
      const loc = block.match(/<loc>([\s\S]*?)<\/loc>/i)?.[1];
      if (loc) childSitemaps.push(decodeText(loc.trim()));
    }
    return { type: 'index', entries: [], childSitemaps };
  }

  const urlTagRe = /<url>([\s\S]*?)<\/url>/gi;
  let match: RegExpExecArray | null;
  while ((match = urlTagRe.exec(xml)) !== null && entries.length < MAX_URLS_PER_SITEMAP) {
    const block = match[1] ?? '';
    const loc = block.match(/<loc>([\s\S]*?)<\/loc>/i)?.[1];
    if (!loc) continue;
    const lastmod = block.match(/<lastmod>([\s\S]*?)<\/lastmod>/i)?.[1] ?? null;
    entries.push({
      url: decodeText(loc.trim()),
      lastmod: lastmod ? decodeText(lastmod.trim()) : null,
      source: '',
    });
  }
  return { type: 'urlset', entries, childSitemaps: [] };
}

function decodeText(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

export class SitemapDiscoveryService {
  constructor(
    private readonly crawler: { checkLink(url: string): Promise<number> },
    private readonly fetchRaw: SitemapFetcher,
  ) {}

  /**
   * Discovers and expands sitemaps for a target origin. `userSitemapUrl` and
   * `robotsSitemaps` are joined with the conventional /sitemap.xml and
   * /sitemap_index.xml candidates. Duplicate sitemap references are fetched
   * once; sitemap loops and nesting are bounded.
   */
  async discover(options: {
    origin: string;
    robotsSitemaps: string[];
    userSitemapUrl?: string | null;
    maxUrls: number;
  }): Promise<SitemapDiscoveryResult> {
    const candidates: string[] = [];
    const seen = new Set<string>();
    const push = (url: string | undefined | null): void => {
      if (!url) return;
      const normalized = normalizeAuditUrl(url);
      if (!normalized || seen.has(normalized)) return;
      seen.add(normalized);
      candidates.push(normalized);
    };

    push(options.userSitemapUrl ?? null);
    for (const url of options.robotsSitemaps) push(url);
    push(new URL('/sitemap.xml', options.origin).toString());
    push(new URL('/sitemap_index.xml', options.origin).toString());

    const sitemaps: DiscoveredSitemap[] = [];
    const allUrls: SitemapEntry[] = [];
    const seenUrls = new Set<string>();
    let inaccessible = 0;
    let invalidUrls = 0;

    const queue: { url: string; depth: number }[] = candidates
      .slice(0, MAX_SITEMAPS_PER_AUDIT)
      .map((url) => ({ url, depth: 0 }));
    const fetched = new Set<string>();

    while (queue.length > 0 && sitemaps.length < MAX_SITEMAPS_PER_AUDIT) {
      const item = queue.shift()!;
      if (fetched.has(item.url)) continue;
      fetched.add(item.url);

      let outcome: SitemapParseOutcome;
      try {
        const raw = await this.fetchRaw(item.url);
        if (raw.status < 200 || raw.status >= 300 || raw.body === null) {
          inaccessible += 1;
          outcome = {
            type: 'unknown',
            entries: [],
            childSitemaps: [],
            error: `HTTP ${raw.status}`,
          };
        } else {
          const xml = raw.isGzip ? await this.decompress(raw.body) : raw.body;
          outcome = parseSitemapXml(xml);
        }
      } catch (error) {
        inaccessible += 1;
        outcome = {
          type: 'unknown',
          entries: [],
          childSitemaps: [],
          error: error instanceof Error ? error.message : 'Sitemap retrieval failed',
        };
      }

      sitemaps.push({ sitemapUrl: item.url, outcome });

      if (outcome.type === 'index') {
        if (item.depth + 1 <= MAX_SITEMAP_NESTING) {
          for (const child of outcome.childSitemaps) {
            queue.push({ url: normalizeAuditUrl(child) ?? child, depth: item.depth + 1 });
          }
        } else {
          outcome.error = `Sitemap nesting deeper than ${MAX_SITEMAP_NESTING} levels ignored`;
        }
      }

      for (const entry of outcome.entries) {
        allUrls.push({ ...entry, source: item.url });
      }
    }

    let originHost: string | null;
    try {
      originHost = new URL(options.origin).hostname.toLowerCase();
    } catch {
      originHost = null;
    }

    const valid: SitemapEntry[] = [];
    let duplicates = 0;
    for (const entry of allUrls) {
      const normalized = normalizeAuditUrl(entry.url);
      if (!normalized) {
        invalidUrls += 1;
        continue;
      }
      // External-domain URL injection: a sitemap may only seed its own origin.
      try {
        const entryHost = new URL(normalized).hostname.toLowerCase();
        if (originHost && entryHost !== originHost) {
          invalidUrls += 1;
          continue;
        }
      } catch {
        invalidUrls += 1;
        continue;
      }
      if (seenUrls.has(normalized)) {
        duplicates += 1;
        continue;
      }
      seenUrls.add(normalized);
      valid.push({ url: normalized, lastmod: entry.lastmod, source: entry.source });
      if (valid.length >= options.maxUrls) break;
    }

    return {
      sitemaps,
      urls: valid,
      metrics: {
        sitemapFiles: sitemaps.length,
        urlsDiscovered: allUrls.length,
        validUrls: valid.length,
        duplicateUrls: duplicates,
        invalidUrls,
        inaccessibleSitemaps: inaccessible,
      },
    };
  }

  private async decompress(text: string): Promise<string> {
    const stream = new Blob([text]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).text();
  }
}

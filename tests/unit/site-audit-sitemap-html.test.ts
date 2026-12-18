import { describe, expect, it } from 'vitest';
import {
  parseSitemapXml,
  SitemapDiscoveryService,
  assertSafeXml,
} from '@/server/infrastructure/crawler/sitemap';
import { analyzePage, extractHtml } from '@/server/infrastructure/crawler/html';
import { buildPdf } from '@/server/lib/pdf';
import {
  AUDIT_THRESHOLDS,
  categoryFor,
  issueFingerprint,
  isPathAllowed,
  normalizeAuditUrl,
  severityFor,
} from '@/server/domain/site-audit';

/** Phase 5 unit tests: sitemap discovery, HTML extraction, PDF writer, domain logic. */

describe('sitemap XML parsing', () => {
  it('parses a urlset with lastmod', () => {
    const outcome = parseSitemapXml(
      '<?xml version="1.0"?><urlset><url><loc>https://example.com/a</loc><lastmod>2026-01-01</lastmod></url><url><loc>https://example.com/b</loc></url></urlset>',
    );
    expect(outcome.type).toBe('urlset');
    expect(outcome.entries).toHaveLength(2);
    expect(outcome.entries[0]?.lastmod).toBe('2026-01-01');
  });

  it('parses a sitemap index and extracts child sitemaps', () => {
    const outcome = parseSitemapXml(
      '<sitemapindex><sitemap><loc>https://example.com/sitemap-1.xml</loc></sitemap><sitemap><loc>https://example.com/sitemap-2.xml</loc></sitemap></sitemapindex>',
    );
    expect(outcome.type).toBe('index');
    expect(outcome.childSitemaps).toEqual([
      'https://example.com/sitemap-1.xml',
      'https://example.com/sitemap-2.xml',
    ]);
  });

  it('rejects entity declarations (XXE / expansion defense)', () => {
    expect(() =>
      assertSafeXml('<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><urlset/>'),
    ).toThrow(/entity/i);
  });

  it('reports malformed/unknown documents instead of throwing', () => {
    const outcome = parseSitemapXml('<html><body>not a sitemap</body></html>');
    expect(outcome.type).toBe('unknown');
    expect(outcome.error).toBeTruthy();
  });

  it('deduplicates URLs and counts invalid ones during discovery', async () => {
    const sitemapBody =
      '<urlset>' +
      '<url><loc>https://example.com/a</loc></url>' +
      '<url><loc>https://example.com/a</loc></url>' +
      '<url><loc>not a url</loc></url>' +
      '<url><loc>https://other-domain.com/injected</loc></url>' +
      '</urlset>';
    const fetchRaw = async (url: string) => {
      if (url === 'https://example.com/sitemap.xml')
        return { status: 200, body: sitemapBody, isGzip: false };
      return { status: 404, body: null, isGzip: false };
    };
    const service = new SitemapDiscoveryService({ checkLink: async () => 200 }, fetchRaw);
    const result = await service.discover({
      origin: 'https://example.com',
      robotsSitemaps: [],
      maxUrls: 100,
    });
    expect(result.metrics.urlsDiscovered).toBe(4);
    expect(result.metrics.duplicateUrls).toBe(1);
    expect(result.metrics.invalidUrls).toBeGreaterThanOrEqual(1);
    expect(result.urls.every((u) => u.url.startsWith('https://example.com/'))).toBe(true);
  });

  it('follows sitemap indexes and stops on loops', async () => {
    const indexBody =
      '<sitemapindex><sitemap><loc>https://example.com/self-index.xml</loc></sitemap><sitemap><loc>https://example.com/leaf.xml</loc></sitemap></sitemapindex>';
    const leafBody = '<urlset><url><loc>https://example.com/page-1</loc></url></urlset>';
    const fetchRaw = async (url: string) => {
      if (url.endsWith('self-index.xml')) return { status: 200, body: indexBody, isGzip: false };
      if (url.endsWith('leaf.xml')) return { status: 200, body: leafBody, isGzip: false };
      return { status: 404, body: null, isGzip: false };
    };
    const service = new SitemapDiscoveryService({ checkLink: async () => 200 }, fetchRaw);
    const result = await service.discover({
      origin: 'https://example.com',
      robotsSitemaps: ['https://example.com/self-index.xml'],
      maxUrls: 100,
    });
    expect(result.metrics.sitemapFiles).toBeGreaterThanOrEqual(2);
    expect(result.urls.map((u) => u.url)).toContain('https://example.com/page-1');
  });

  it('records inaccessible sitemaps', async () => {
    const fetchRaw = async () => ({ status: 500, body: null, isGzip: false });
    const service = new SitemapDiscoveryService({ checkLink: async () => 500 }, fetchRaw);
    const result = await service.discover({
      origin: 'https://example.com',
      robotsSitemaps: [],
      maxUrls: 10,
    });
    expect(result.metrics.inaccessibleSitemaps).toBeGreaterThan(0);
  });
});

describe('HTML extraction and page analysis', () => {
  const html = `<!doctype html>
<html>
<head>
  <title>Test Page</title>
  <meta name="description" content="A test page">
  <meta name="robots" content="noindex, follow">
  <link rel="canonical" href="https://example.com/canonical">
</head>
<body>
  <h1>Main Heading</h1>
  <h2>Sub</h2>
  <h4>Skipped H3</h4>
  <p>Word word word word word word word word word word.</p>
  <a href="/internal">Internal link</a>
  <a href="https://external.com/x" rel="nofollow">External</a>
  <img src="/img.png">
  <img src="/decorative.png" alt="">
</body>
</html>`;

  it('extracts metadata, headings, links and images', () => {
    const extracted = extractHtml(html);
    expect(extracted.title).toBe('Test Page');
    expect(extracted.metaDescription).toBe('A test page');
    expect(extracted.metaRobots).toBe('noindex, follow');
    expect(extracted.canonical).toBe('https://example.com/canonical');
    expect(extracted.h1s).toEqual(['Main Heading']);
    expect(extracted.links).toHaveLength(2);
    expect(extracted.images).toHaveLength(2);
    expect(extracted.lang).toBeNull();
  });

  it('detects per-page issues with documented severities', () => {
    const analysis = analyzePage(
      {
        finalUrl: 'https://example.com/page',
        normalizedUrl: 'https://example.com/page',
        httpStatus: 200,
        contentType: 'text/html',
        responseTimeMs: 10,
        contentSize: 1000,
        crawlDepth: 1,
        html,
      },
      AUDIT_THRESHOLDS,
    );
    const types = analysis.issues.map((i) => i.issueType);
    expect(types).toContain('noindex_page');
    expect(types).toContain('missing_language_declaration');
    expect(types).toContain('skipped_heading_level');
    expect(types).toContain('image_missing_alt');
    expect(types).toContain('image_empty_alt');
    expect(types).toContain('image_missing_dimensions');
    expect(severityFor('noindex_page')).toBe('high');
    expect(categoryFor('image_missing_alt')).toBe('images');
    expect(analysis.isIndexable).toBe(false);
  });

  it('flags 4xx and 5xx responses and missing titles', () => {
    const analysis = analyzePage(
      {
        finalUrl: 'https://example.com/broken',
        normalizedUrl: 'https://example.com/broken',
        httpStatus: 404,
        contentType: 'text/html',
        responseTimeMs: 5,
        contentSize: 0,
        crawlDepth: 1,
        html: '<html><head></head><body></body></html>',
      },
      AUDIT_THRESHOLDS,
    );
    const types = analysis.issues.map((i) => i.issueType);
    expect(types).toContain('client_error_4xx');
    expect(types).toContain('missing_title');
    expect(severityFor('server_error_5xx')).toBe('critical');
  });

  it('never marks a low-word-count page as more than a review signal', () => {
    const analysis = analyzePage(
      {
        finalUrl: 'https://example.com/thin',
        normalizedUrl: 'https://example.com/thin',
        httpStatus: 200,
        contentType: 'text/html',
        responseTimeMs: 5,
        contentSize: 100,
        crawlDepth: 1,
        html: '<html><body><p>Only a few words</p></body></html>',
      },
      AUDIT_THRESHOLDS,
    );
    const low = analysis.issues.find((i) => i.issueType === 'low_word_count');
    expect(low).toBeTruthy();
    expect(low?.recommendation).toContain('not proof of poor quality');
  });
});

describe('URL normalization, path scope and fingerprints', () => {
  it('strips tracking parameters, hashes and trailing slashes deterministically', () => {
    expect(normalizeAuditUrl('HTTPS://Example.com/a/?utm_source=x#frag')).toBe(
      'https://example.com/a',
    );
    expect(normalizeAuditUrl('https://example.com/a/?b=2&a=1')).toBe(
      'https://example.com/a?a=1&b=2',
    );
    expect(normalizeAuditUrl('https://example.com/a/?fbclid=xyz')).toBe('https://example.com/a');
    expect(normalizeAuditUrl('https://example.com/a/?page=2')).toBe('https://example.com/a?page=2');
    expect(normalizeAuditUrl('javascript:alert(1)')).toBeNull();
  });

  it('matches excluded and included path patterns', () => {
    expect(isPathAllowed('https://x.com/blog/post-1', ['/blog/*'], [])).toBe(false);
    expect(isPathAllowed('https://x.com/docs/page', ['/blog/*'], [])).toBe(true);
    expect(isPathAllowed('https://x.com/anything', [], ['/docs/*'])).toBe(false);
    expect(isPathAllowed('https://x.com/docs/page', [], ['/docs/*'])).toBe(true);
  });

  it('fingerprints issues per type and URL, never merging pages', () => {
    expect(issueFingerprint('missing_title', 'https://a.com/')).not.toBe(
      issueFingerprint('missing_title', 'https://b.com/'),
    );
    expect(issueFingerprint('missing_title', 'https://a.com/')).toBe(
      issueFingerprint('missing_title', 'https://a.com/'),
    );
  });
});

describe('PDF report writer', () => {
  it('produces a structurally valid PDF', () => {
    const pdf = buildPdf('Audit Summary', [
      { heading: 'Section', lines: ['Hello world', 'Second line'] },
    ]);
    const text = new TextDecoder().decode(pdf);
    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text.includes('/Type /Catalog')).toBe(true);
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(text).toContain('Hello world');
  });
});

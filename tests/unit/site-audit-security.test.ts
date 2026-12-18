import { describe, expect, it } from 'vitest';
import {
  classifyIp,
  CrawlBlockedError,
  isAllowedByRobots,
  parseRobotsTxt,
  validateCrawlUrl,
  validateRedirectHop,
} from '@/server/domain/crawler-security';

/** Phase 5 security tests: SSRF boundary on the URL validation layer. */

async function expectBlocked(
  url: string,
  code: string,
  resolveDns?: (h: string) => Promise<string[]>,
) {
  try {
    await validateCrawlUrl(url, resolveDns ? { resolveDns } : {});
    expect.fail(`expected ${url} to be blocked with ${code}`);
  } catch (error) {
    expect(error).toBeInstanceOf(CrawlBlockedError);
    expect((error as CrawlBlockedError).code).toBe(code);
  }
}

describe('crawler security: URL validation', () => {
  it('accepts a plain public https URL', async () => {
    const normalized = await validateCrawlUrl('https://example.com/page?x=1');
    expect(normalized).toBe('https://example.com/page?x=1');
  });

  it('rejects non-http schemes', async () => {
    await expectBlocked('ftp://example.com/file', 'disallowed_scheme');
    await expectBlocked('file:///etc/passwd', 'disallowed_scheme');
    await expectBlocked('gopher://example.com', 'disallowed_scheme');
  });

  it('rejects embedded credentials', async () => {
    await expectBlocked('https://user:pass@example.com/', 'embedded_credentials');
  });

  it('rejects disallowed ports', async () => {
    await expectBlocked('https://example.com:22/', 'disallowed_port');
    await expectBlocked('http://example.com:3306/', 'disallowed_port');
    await expectBlocked('https://example.com:9000/', 'disallowed_port');
  });

  it('allows permitted alternate ports', async () => {
    await expect(validateCrawlUrl('http://example.com:8080/')).resolves.toBe(
      'http://example.com:8080/',
    );
  });

  it('rejects localhost and loopback IP literals', async () => {
    await expectBlocked('http://localhost/', 'private_network');
    await expectBlocked('http://127.0.0.1/', 'private_network');
    await expectBlocked('http://127.254.1.1/', 'private_network');
    await expectBlocked('http://[::1]/', 'private_network');
    await expectBlocked('http://0.0.0.0/', 'private_network');
  });

  it('rejects private IPv4 ranges', async () => {
    await expectBlocked('http://10.1.2.3/', 'private_network');
    await expectBlocked('http://192.168.1.1/', 'private_network');
    await expectBlocked('http://172.16.0.9/', 'private_network');
    await expectBlocked('http://172.31.255.1/', 'private_network');
  });

  it('rejects link-local, multicast and reserved ranges', async () => {
    await expectBlocked('http://169.254.1.1/', 'private_network');
    await expectBlocked('http://224.0.0.1/', 'private_network');
    await expectBlocked('http://240.0.0.1/', 'private_network');
    await expectBlocked('http://100.64.0.1/', 'private_network');
  });

  it('rejects cloud metadata endpoints', async () => {
    await expectBlocked('http://169.254.169.254/latest/meta-data/', 'metadata_endpoint');
    await expectBlocked('http://metadata.google.internal/computeMetadata/v1/', 'metadata_endpoint');
    await expectBlocked('http://metadata.azure.com/metadata/instance', 'metadata_endpoint');
  });

  it('rejects private IPv6 ranges', async () => {
    await expectBlocked('http://[fe80::1]/', 'private_network');
    await expectBlocked('http://[fc00::1]/', 'private_network');
    await expectBlocked('http://[fd12::1]/', 'private_network');
  });

  it('accepts IPv4-mapped public addresses but rejects mapped private ones', async () => {
    await expectBlocked('http://[::ffff:10.0.0.1]/', 'private_network');
    expect(classifyIp('::ffff:8.8.8.8')).toBe('public');
  });

  it('rejects DNS that resolves to private or metadata IPs', async () => {
    await expectBlocked('http://internal.example.com/', 'private_network', async () => [
      '10.0.0.5',
    ]);
    await expectBlocked('http://meta.example.com/', 'metadata_endpoint', async () => [
      '169.254.169.254',
    ]);
  });

  it('requires DNS resolution to return addresses', async () => {
    await expectBlocked('http://nx.example.com/', 'dns_private', async () => []);
  });

  it('validates every redirect hop independently', async () => {
    const next = await validateRedirectHop('https://example.com/a', '/b');
    expect(next).toBe('https://example.com/b');
    await expect(
      validateRedirectHop('https://example.com/a', 'http://10.0.0.1/b'),
    ).rejects.toBeInstanceOf(CrawlBlockedError);
    await expect(
      validateRedirectHop('https://example.com/a', 'http://169.254.169.254/latest/meta-data/'),
    ).rejects.toMatchObject({ code: 'metadata_endpoint' });
    await expect(validateRedirectHop('https://example.com/a', 'http://[')).rejects.toBeInstanceOf(
      CrawlBlockedError,
    );
  });
});

describe('robots.txt parsing', () => {
  it('applies specific user-agent rules over wildcard', () => {
    const robots = parseRobotsTxt(
      [
        'User-agent: *',
        'Disallow: /private/',
        'User-agent: openseotracker',
        'Disallow: /filtered/',
        'Allow: /filtered/ok/',
        '',
      ].join('\n'),
      'openseotracker',
    );
    expect(isAllowedByRobots('https://example.com/public/page', robots)).toBe(true);
    expect(isAllowedByRobots('https://example.com/filtered/page', robots)).toBe(false);
    expect(isAllowedByRobots('https://example.com/filtered/ok/page', robots)).toBe(true);
    expect(isAllowedByRobots('https://example.com/private/page', robots)).toBe(true);
  });

  it('falls back to wildcard rules', () => {
    const robots = parseRobotsTxt('User-agent: *\nDisallow: /admin/\n', 'someotherbot');
    expect(isAllowedByRobots('https://example.com/admin/x', robots)).toBe(false);
    expect(isAllowedByRobots('https://example.com/other', robots)).toBe(true);
  });

  it('extracts sitemap directives and crawl-delay', () => {
    const robots = parseRobotsTxt(
      'Sitemap: https://example.com/sitemap.xml\nUser-agent: *\nCrawl-delay: 2\nDisallow: /x\n',
      '*',
    );
    expect(robots.sitemaps).toEqual(['https://example.com/sitemap.xml']);
    expect(robots.crawlDelaySeconds).toBe(2);
  });

  it('treats unreachable robots as allow-all with the error recorded', () => {
    const robots = parseRobotsTxt('', 'openseotracker');
    expect(isAllowedByRobots('https://example.com/anything', robots)).toBe(true);
  });
});

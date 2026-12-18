import { describe, expect, it } from 'vitest';
import {
  detectRankPosition,
  extractCompetitorPositions,
  extractSerpFeatures,
  matchesDomain,
  normalizeDomain,
  positionChange,
} from '@/server/domain/rank-detection';
import type { SerpItem } from '@/server/providers/types';

/** Phase 3 unit tests: pure rank detection logic. */

function item(overrides: Partial<SerpItem> & { position: number }): SerpItem {
  return {
    type: 'organic',
    title: 'T',
    url: `https://d${overrides.position}.example/page`,
    domain: `d${overrides.position}.example`,
    description: null,
    displayedUrl: null,
    breadcrumb: null,
    additionalData: null,
    ...overrides,
  };
}

describe('normalizeDomain', () => {
  it('strips scheme, www, port, path, and lowercases', () => {
    expect(normalizeDomain('https://www.Example.com:8443/some/path')).toBe('example.com');
    expect(normalizeDomain('EXAMPLE.ORG')).toBe('example.org');
    expect(normalizeDomain('  blog.example.net  ')).toBe('blog.example.net');
  });

  it('returns null for implausible hostnames', () => {
    expect(normalizeDomain('')).toBeNull();
    expect(normalizeDomain('localhost')).toBeNull();
    expect(normalizeDomain('not a domain')).toBeNull();
  });
});

describe('matchesDomain', () => {
  it('matches www-insensitively', () => {
    expect(matchesDomain('www.example.com', 'example.com')).toBe(true);
    expect(matchesDomain('example.com', 'www.example.com')).toBe(true);
  });

  it('matches subdomains in subdomain mode only', () => {
    expect(matchesDomain('blog.example.com', 'example.com', 'subdomain')).toBe(true);
    expect(matchesDomain('deep.blog.example.com', 'example.com', 'subdomain')).toBe(true);
    expect(matchesDomain('blog.example.com', 'example.com', 'exact')).toBe(false);
  });

  it('does not match lookalike domains', () => {
    expect(matchesDomain('notexample.com', 'example.com')).toBe(false);
    expect(matchesDomain('example.com.evil.io', 'example.com')).toBe(false);
  });

  it('never matches null/empty domains', () => {
    expect(matchesDomain(null, 'example.com')).toBe(false);
    expect(matchesDomain('', 'example.com')).toBe(false);
  });
});

describe('detectRankPosition', () => {
  it('finds the best organic position of the target domain', () => {
    const items = [
      item({ position: 1, domain: 'other.com' }),
      item({ position: 5, domain: 'example.com' }),
      item({ position: 9, domain: 'blog.example.com' }),
    ];
    const result = detectRankPosition(items, 'example.com', { depth: 10 });
    expect(result.found).toBe(true);
    expect(result.position).toBe(5);
    expect(result.rankingUrl).toContain('d5.example');
  });

  it('returns found=false with position=null (never 0) when absent', () => {
    const result = detectRankPosition([item({ position: 1, domain: 'other.com' })], 'example.com', {
      depth: 10,
    });
    expect(result.found).toBe(false);
    expect(result.position).toBeNull();
  });

  it('ignores paid and non-organic result types', () => {
    const items = [
      item({ position: 1, type: 'paid', domain: 'example.com' }),
      item({ position: 2, type: 'featured_snippet', domain: 'example.com' }),
      item({ position: 3, domain: 'other.com' }),
    ];
    const result = detectRankPosition(items, 'example.com', { depth: 10 });
    expect(result.found).toBe(false);
    expect(result.position).toBeNull();
  });

  it('respects the observation depth', () => {
    const items = [item({ position: 25, domain: 'example.com' })];
    expect(detectRankPosition(items, 'example.com', { depth: 20 }).found).toBe(false);
    expect(detectRankPosition(items, 'example.com', { depth: 100 }).position).toBe(25);
  });

  it('ignores invalid positions below 1', () => {
    const result = detectRankPosition(
      [item({ position: 0, domain: 'example.com' })],
      'example.com',
      { depth: 10 },
    );
    expect(result.found).toBe(false);
  });
});

describe('extractCompetitorPositions', () => {
  it('returns the best organic position per non-target domain', () => {
    const items = [
      item({ position: 1, domain: 'example.com' }),
      item({ position: 2, domain: 'comp-a.com' }),
      item({ position: 6, domain: 'comp-a.com' }),
      item({ position: 3, domain: 'comp-b.com' }),
    ];
    const result = extractCompetitorPositions(items, 'example.com', { depth: 10 });
    expect(result).toEqual([
      { domain: 'comp-a.com', bestPosition: 2, rankingUrl: expect.any(String) },
      { domain: 'comp-b.com', bestPosition: 3, rankingUrl: expect.any(String) },
    ]);
  });

  it('excludes paid results from competitor positions', () => {
    const items = [item({ position: 1, type: 'paid', domain: 'comp-a.com' })];
    expect(extractCompetitorPositions(items, 'example.com', { depth: 10 })).toEqual([]);
  });
});

describe('extractSerpFeatures', () => {
  it('lists distinct non-organic types', () => {
    const items = [
      item({ position: 1, type: 'paid' }),
      item({ position: 2, type: 'featured_snippet' }),
      item({ position: 3, type: 'paid' }),
      item({ position: 4 }),
    ];
    expect(extractSerpFeatures(items)).toEqual(['paid', 'featured_snippet']);
  });
});

describe('positionChange', () => {
  it('computes prev − current (positive = improvement)', () => {
    expect(positionChange(8, 3)).toBe(5);
    expect(positionChange(3, 8)).toBe(-5);
    expect(positionChange(5, 5)).toBe(0);
  });

  it('is null-safe in both directions', () => {
    expect(positionChange(null, 3)).toBeNull();
    expect(positionChange(3, null)).toBeNull();
    expect(positionChange(null, null)).toBeNull();
  });
});

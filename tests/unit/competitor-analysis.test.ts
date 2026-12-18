import { describe, expect, it } from 'vitest';
import {
  canonicalKeyword,
  classifyKeywordCategory,
  OPPORTUNITY_SCORE_VERSION,
  opportunityFacets,
  opportunityScore,
  overlapPercentage,
  positionDifference,
  providerCacheKey,
  rootDomain,
} from '@/server/domain/competitor-analysis';

/** Phase 4 unit tests: pure competitor-analysis domain logic. */

describe('canonicalKeyword', () => {
  it('trims, collapses whitespace, lowercases', () => {
    expect(canonicalKeyword('  Best   SEO  Tools ')).toBe('best seo tools');
    expect(canonicalKeyword('SEO Tools')).toBe('seo tools');
  });
});

describe('rootDomain', () => {
  it('strips subdomains and scheme leftovers', () => {
    expect(rootDomain('www.example.com')).toBe('example.com');
    expect(rootDomain('blog.shop.example.com')).toBe('example.com');
    expect(rootDomain('example.com')).toBe('example.com');
  });

  it('keeps two-part public suffixes together', () => {
    expect(rootDomain('shop.co.uk')).toBe('shop.co.uk');
    expect(rootDomain('www.shop.co.uk')).toBe('shop.co.uk');
    expect(rootDomain('sub.shop.co.uk')).toBe('shop.co.uk');
  });

  it('returns null for garbage', () => {
    expect(rootDomain('')).toBeNull();
    expect(rootDomain('localhost')).toBeNull();
  });
});

describe('classifyKeywordCategory', () => {
  it('classifies shared, missing, target_unique, null', () => {
    expect(classifyKeywordCategory({ position: 3, url: 'a' }, { position: 5, url: 'b' })).toBe(
      'shared',
    );
    expect(classifyKeywordCategory(null, { position: 5, url: 'b' })).toBe('missing');
    expect(classifyKeywordCategory({ position: 3, url: 'a' }, null)).toBe('target_unique');
    expect(classifyKeywordCategory(null, null)).toBeNull();
  });
});

describe('positionDifference', () => {
  it('is competitor − target, null-safe', () => {
    expect(positionDifference(3, 7)).toBe(4);
    expect(positionDifference(7, 3)).toBe(-4);
    expect(positionDifference(null, 3)).toBeNull();
    expect(positionDifference(3, null)).toBeNull();
  });
});

describe('overlapPercentage', () => {
  it('computes shared share of the union', () => {
    expect(overlapPercentage(50, 30, 20)).toBeCloseTo(50);
    expect(overlapPercentage(0, 10, 10)).toBe(0);
  });

  it('returns null on zero denominator, never fake 0%', () => {
    expect(overlapPercentage(0, 0, 0)).toBeNull();
  });
});

describe('opportunityScore', () => {
  it('scores full data deterministically and version-stamps', () => {
    const result = opportunityScore({
      searchVolume: 5000,
      cpc: 1.2,
      searchIntent: 'commercial',
      targetPosition: null,
      competitorPosition: 2,
      competingCompetitors: 1,
    });
    expect(result.version).toBe(OPPORTUNITY_SCORE_VERSION);
    expect(result.score).toBeGreaterThan(0);
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.missingInputs).toEqual([]);
    expect(result.suggestedType).toBe('missing_keyword');
  });

  it('tracks missing inputs instead of silently zeroing', () => {
    const result = opportunityScore({
      searchVolume: null,
      cpc: null,
      searchIntent: null,
      targetPosition: null,
      competitorPosition: null,
      competingCompetitors: null,
    });
    expect(result.missingInputs).toContain('searchVolume');
    expect(result.missingInputs).toContain('searchIntent');
    expect(result.missingInputs).toContain('competingCompetitors');
    expect(result.components.volume).toBeNull();
  });

  it('reduces competition points with more competing competitors', () => {
    const few = opportunityScore({
      searchVolume: 100,
      cpc: null,
      searchIntent: 'informational',
      targetPosition: 5,
      competitorPosition: 1,
      competingCompetitors: 1,
    });
    const many = opportunityScore({
      searchVolume: 100,
      cpc: null,
      searchIntent: 'informational',
      targetPosition: 5,
      competitorPosition: 1,
      competingCompetitors: 4,
    });
    expect(many.score).toBeLessThan(few.score);
  });

  it('flags weak rankings as weak_ranking', () => {
    const result = opportunityScore({
      searchVolume: 100,
      cpc: null,
      searchIntent: 'informational',
      targetPosition: 25,
      competitorPosition: 3,
      competingCompetitors: 1,
    });
    expect(result.suggestedType).toBe('weak_ranking');
  });
});

describe('opportunityFacets', () => {
  it('flags high volume, commercial intent and long tail', () => {
    expect(
      opportunityFacets({
        searchVolume: 5000,
        searchIntent: 'commercial',
        keyword: 'best crm software',
      }),
    ).toContain('high_volume');
    expect(
      opportunityFacets({
        searchVolume: 5000,
        searchIntent: 'commercial',
        keyword: 'best crm software',
      }),
    ).toContain('commercial_intent');
    expect(
      opportunityFacets({
        searchVolume: 50,
        searchIntent: 'informational',
        keyword: 'how do search engines work',
      }),
    ).toContain('long_tail');
    expect(opportunityFacets({ searchVolume: null, searchIntent: null, keyword: 'seo' })).toEqual(
      [],
    );
  });
});

describe('providerCacheKey', () => {
  it('is deterministic and ignores extra key order', () => {
    const a = providerCacheKey({
      provider: 'dataforseo',
      endpoint: 'domain_rank_overview',
      domain: 'Example.com',
      locationCode: 2840,
      languageCode: 'en',
      extra: { b: 2, a: 1 },
    });
    const b = providerCacheKey({
      provider: 'dataforseo',
      endpoint: 'domain_rank_overview',
      domain: 'example.com',
      locationCode: 2840,
      languageCode: 'en',
      extra: { a: 1, b: 2 },
    });
    expect(a).toBe(b);
  });

  it('differs per domain and location', () => {
    const base = {
      provider: 'dataforseo',
      endpoint: 'domain_rank_overview',
      locationCode: 2840,
      languageCode: 'en',
    };
    expect(providerCacheKey({ ...base, domain: 'a.com' })).not.toBe(
      providerCacheKey({ ...base, domain: 'b.com' }),
    );
    expect(providerCacheKey({ ...base, domain: 'a.com' })).not.toBe(
      providerCacheKey({ ...base, domain: 'a.com', locationCode: 2124 }),
    );
  });
});

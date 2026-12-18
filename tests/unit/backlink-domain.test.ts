import { describe, expect, it } from 'vitest';
import {
  backlinkDedupKey,
  categorizeAnchor,
  classifyGap,
  normalizeAnchor,
  OPPORTUNITY_SCORE_VERSION,
  parseBacklinkTarget,
  scoreOpportunity,
} from '@/server/domain/backlinks';

/** Phase 6 unit tests: transparent backlink domain rules. */

describe('parseBacklinkTarget', () => {
  it('normalizes domain targets (strips scheme, www, port, case)', () => {
    expect(parseBacklinkTarget('https://WWW.Example.com:443/', 'domain')).toEqual({
      target: 'example.com',
      normalizedDomain: 'example.com',
    });
  });

  it('keeps subdomain targets distinct from the bare domain', () => {
    expect(parseBacklinkTarget('blog.example.com', 'subdomain')?.normalizedDomain).toBe(
      'blog.example.com',
    );
  });

  it('requires absolute http(s) URLs for page targets', () => {
    expect(parseBacklinkTarget('example.com/page', 'page')).toBeNull();
    expect(parseBacklinkTarget('ftp://example.com/page', 'page')).toBeNull();
    expect(parseBacklinkTarget('https://example.com/page?a=1', 'page')?.target).toBe(
      'https://example.com/page?a=1',
    );
  });

  it('rejects empty and non-hostname input', () => {
    expect(parseBacklinkTarget('   ', 'domain')).toBeNull();
    expect(parseBacklinkTarget('not a host', 'domain')).toBeNull();
  });
});

describe('backlinkDedupKey', () => {
  it('is stable for identical observations', () => {
    const a = backlinkDedupKey({
      sourceUrl: 'https://Source.Example/page',
      targetUrl: 'https://target.example/',
      anchorText: ' Click Here ',
      linkType: 'anchor',
    });
    const b = backlinkDedupKey({
      sourceUrl: 'https://source.example/page',
      targetUrl: 'https://target.example/',
      anchorText: 'click here',
      linkType: 'anchor',
    });
    expect(a).toBe(b);
  });

  it('differs when source URL or anchor differs', () => {
    const base = { sourceUrl: 'https://a.example/', targetUrl: 'https://t.example/' };
    const key = backlinkDedupKey(base);
    expect(backlinkDedupKey({ ...base, sourceUrl: 'https://a.example/other' })).not.toBe(key);
    expect(backlinkDedupKey({ ...base, anchorText: 'x' })).not.toBe(key);
  });

  it('is a 64-char sha256 hex digest', () => {
    expect(backlinkDedupKey({ sourceUrl: 'a', targetUrl: 'b' })).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('categorizeAnchor', () => {
  it('detects image or empty anchors', () => {
    expect(categorizeAnchor(null, 'example.com')).toBe('image_or_empty');
    expect(categorizeAnchor('   ', 'example.com')).toBe('image_or_empty');
  });

  it('detects naked URLs', () => {
    expect(categorizeAnchor('https://example.com', 'example.com')).toBe('naked_url');
    expect(categorizeAnchor('www.example.com', 'example.com')).toBe('naked_url');
  });

  it('detects branded anchors containing the domain name', () => {
    expect(categorizeAnchor('Example.com SEO tools', 'example.com')).toBe('branded');
  });

  it('detects generic phrases from the fixed list', () => {
    expect(categorizeAnchor('click here', 'example.com')).toBe('generic');
    expect(categorizeAnchor('Read More', 'example.com')).toBe('generic');
  });

  it('falls back to other', () => {
    expect(categorizeAnchor('best coffee guide', 'example.com')).toBe('other');
  });
});

describe('normalizeAnchor', () => {
  it('lowercases and collapses whitespace', () => {
    expect(normalizeAnchor('  Best   SEO  Tools ')).toBe('best seo tools');
  });

  it('maps missing anchors to the (empty) key', () => {
    expect(normalizeAnchor(null)).toBe('(empty)');
    expect(normalizeAnchor('')).toBe('(empty)');
  });
});

describe('classifyGap', () => {
  it('classifies all four cases transparently', () => {
    expect(classifyGap({ targetLinkExists: true, linkingCompetitors: 2 })).toBe('shared');
    expect(classifyGap({ targetLinkExists: true, linkingCompetitors: 0 })).toBe('target_only');
    expect(classifyGap({ targetLinkExists: false, linkingCompetitors: 1 })).toBe('competitor_only');
    expect(classifyGap({ targetLinkExists: false, linkingCompetitors: 3 })).toBe(
      'multi_competitor',
    );
  });
});

describe('scoreOpportunity (model v1)', () => {
  it('treats missing data as neutral, never as zero', () => {
    const neutral = scoreOpportunity({
      linkingCompetitors: null,
      domainRank: null,
      dofollow: null,
      backlinkCount: null,
      lastSeenDaysAgo: null,
      spamScore: null,
    });
    expect(neutral).toBe(50);
  });

  it('reaches the maximum with perfect inputs', () => {
    const best = scoreOpportunity({
      linkingCompetitors: 5,
      domainRank: 1000,
      dofollow: true,
      backlinkCount: 1000,
      lastSeenDaysAgo: 0,
      spamScore: null,
    });
    expect(best).toBe(100);
  });

  it('applies the documented spam-score penalty (up to 20 points)', () => {
    const base = {
      linkingCompetitors: null,
      domainRank: null,
      dofollow: null,
      backlinkCount: null,
      lastSeenDaysAgo: null,
    };
    const noSpam = scoreOpportunity({ ...base, spamScore: null });
    const maxSpam = scoreOpportunity({ ...base, spamScore: 10 });
    expect(maxSpam).toBe(noSpam - 20);
    const halfSpam = scoreOpportunity({ ...base, spamScore: 5 });
    expect(noSpam - halfSpam).toBe(10);
  });

  it('clamps to 0..100 and is versioned', () => {
    expect(
      scoreOpportunity({
        linkingCompetitors: 0,
        domainRank: 0,
        dofollow: false,
        backlinkCount: 0,
        lastSeenDaysAgo: 3650,
        spamScore: 100,
      }),
    ).toBe(0);
    expect(OPPORTUNITY_SCORE_VERSION).toBe('v1');
  });

  it('scores more linking competitors higher', () => {
    const base = {
      domainRank: 400,
      dofollow: true,
      backlinkCount: 20,
      lastSeenDaysAgo: 5,
      spamScore: null,
    };
    const one = scoreOpportunity({ ...base, linkingCompetitors: 1 });
    const two = scoreOpportunity({ ...base, linkingCompetitors: 2 });
    const three = scoreOpportunity({ ...base, linkingCompetitors: 3 });
    expect(one).toBeLessThan(two);
    expect(two).toBeLessThan(three);
  });
});

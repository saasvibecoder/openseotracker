import { describe, expect, it } from 'vitest';
import {
  aggregateSentiment,
  classifySentiment,
  detectMentions,
  extractCitations,
  nextAiRunAt,
  normalizeBrandName,
  normalizePrompt,
  shareOfVoice,
} from '@/server/domain/ai-visibility';
import { classifyAiHttp, extractJsonObject, AiProviderError } from '@/server/providers/ai/adapters';

/** Phase 7 unit tests: AI visibility detection + AI provider helpers. */

describe('prompt/brand normalization', () => {
  it('normalizes prompts for dedup (case, whitespace)', () => {
    expect(normalizePrompt('  Best   CRM   tools ')).toBe('best crm tools');
    expect(normalizePrompt('Best CRM tools')).toBe(normalizePrompt('  BEST CRM TOOLS  '));
  });

  it('normalizes brand names', () => {
    expect(normalizeBrandName('  Acme  Corp ')).toBe('acme corp');
  });

  it('computes the next run from frequency', () => {
    expect(nextAiRunAt('daily', 1000)).toBe(1000 + 86_400);
    expect(nextAiRunAt('weekly', 1000)).toBe(1000 + 604_800);
  });
});

describe('mention detection', () => {
  it('finds brand and competitor mentions case-insensitively', () => {
    const mentions = detectMentions(
      'Acme Corp is popular; also consider BetaWorks and GAMMA LLC.',
      'Acme Corp',
      ['Betaworks', 'Gamma LLC'],
    );
    expect(mentions).toContainEqual({ mentionType: 'brand', name: 'acme corp' });
    expect(mentions).toContainEqual({ mentionType: 'competitor', name: 'betaworks' });
    expect(mentions).toContainEqual({ mentionType: 'competitor', name: 'gamma llc' });
  });

  it('does not match partial words', () => {
    expect(detectMentions('AcmeCorp is one word', 'acme', [])).toEqual([]);
    expect(detectMentions('acme inc', 'acme', [])).toEqual([
      { mentionType: 'brand', name: 'acme' },
    ]);
  });

  it('does not shadow the brand when a competitor name contains it', () => {
    const mentions = detectMentions('Acme Pro is a competitor', 'acme', ['Acme Pro']);
    expect(mentions).toEqual([{ mentionType: 'competitor', name: 'acme pro' }]);
  });

  it('returns empty for unrelated text', () => {
    expect(detectMentions('nothing relevant here', 'acme', ['beta'])).toEqual([]);
  });
});

describe('sentiment classification', () => {
  it('classifies positive context', () => {
    expect(classifySentiment('Acme is the best tool, highly rated', 'acme')).toBe('positive');
  });

  it('classifies negative context', () => {
    expect(classifySentiment('Avoid Acme, it is unreliable and outdated', 'acme')).toBe('negative');
  });

  it('is neutral when no lexicon terms appear', () => {
    expect(classifySentiment('Acme sells software', 'acme')).toBe('neutral');
  });

  it('aggregates sentiment counts', () => {
    expect(aggregateSentiment(['positive', 'positive', 'neutral', 'negative'])).toEqual({
      positive: 2,
      neutral: 1,
      negative: 1,
    });
  });
});

describe('citation extraction', () => {
  it('extracts unique URLs and flags the target domain', () => {
    const citations = extractCitations(
      'See https://example.com/guide and https://www.other.test/page. Also https://example.com/guide again.',
      'example.com',
    );
    expect(citations).toHaveLength(2);
    expect(citations[0]).toMatchObject({
      url: 'https://example.com/guide',
      normalizedDomain: 'example.com',
      isTargetDomain: true,
    });
    expect(citations[1]).toMatchObject({
      normalizedDomain: 'other.test',
      isTargetDomain: false,
    });
  });

  it('respects subdomain matching for the target', () => {
    const withSub = extractCitations('https://blog.example.com/post', 'example.com', true);
    expect(withSub[0]?.isTargetDomain).toBe(true);
    const exact = extractCitations('https://blog.example.com/post', 'example.com', false);
    expect(exact[0]?.isTargetDomain).toBe(false);
  });

  it('strips trailing punctuation and skips junk', () => {
    const citations = extractCitations('Visit https://ok.test/a, or not-a-url', 'example.com');
    expect(citations).toEqual([
      { url: 'https://ok.test/a', normalizedDomain: 'ok.test', isTargetDomain: false },
    ]);
  });
});

describe('share of voice', () => {
  it('computes percentages over tracked names', () => {
    const sov = shareOfVoice({
      brandMentions: 3,
      competitorMentions: [
        { name: 'beta', mentions: 3 },
        { name: 'gamma', mentions: 6 },
      ],
    });
    expect(sov).toEqual([
      { name: 'brand', mentions: 3, sharePercent: 25 },
      { name: 'beta', mentions: 3, sharePercent: 25 },
      { name: 'gamma', mentions: 6, sharePercent: 50 },
    ]);
  });

  it('returns zeros when nothing is mentioned', () => {
    const sov = shareOfVoice({
      brandMentions: 0,
      competitorMentions: [{ name: 'beta', mentions: 0 }],
    });
    expect(sov.every((entry) => entry.sharePercent === 0)).toBe(true);
  });
});

describe('AI provider helpers', () => {
  it('extracts a JSON object from prose and fences', () => {
    expect(extractJsonObject('Sure! {"answer": "hi"}')).toEqual({ answer: 'hi' });
    expect(extractJsonObject('```json\n{"tool": "t", "args": {}}\n```')).toEqual({
      tool: 't',
      args: {},
    });
    expect(extractJsonObject('no json here')).toBeNull();
  });

  it('classifies HTTP failures with retry semantics', () => {
    expect(classifyAiHttp(401, '')).toMatchObject({ code: 'AI_UNAUTHORIZED', retryable: false });
    expect(classifyAiHttp(429, '')).toMatchObject({ code: 'AI_RATE_LIMITED', retryable: true });
    expect(classifyAiHttp(503, '')).toMatchObject({ code: 'AI_UNAVAILABLE', retryable: true });
    expect(classifyAiHttp(400, 'bad')).toMatchObject({ code: 'AI_BAD_REQUEST', retryable: false });
  });

  it('exposes the error code for usage recording', () => {
    const error = new AiProviderError('AI_TIMEOUT', 'timed out', true);
    expect(error.code).toBe('AI_TIMEOUT');
    expect(error.retryable).toBe(true);
  });
});

/**
 * Tolerant HTML extraction (Phase 5).
 *
 * A small, dependency-free tag scanner sufficient for technical SEO signals:
 * title, meta description/robots/viewport, canonical, headings, links,
 * images, word count and language declaration. It is NOT a full HTML parser:
 * malformed markup is skipped rather than repaired, and `invalid_html_structure`
 * detection relies on tag-balance signals. Script/style contents are ignored
 * and never executed.
 */

export interface ExtractedLink {
  href: string;
  anchorText: string;
  rel: string[];
}

export interface ExtractedImage {
  src: string;
  alt: string | null;
  width: number | null;
  height: number | null;
}

export interface ExtractedHtml {
  title: string | null;
  metaDescription: string | null;
  metaRobots: string | null;
  viewport: string | null;
  canonical: string | null;
  lang: string | null;
  h1s: string[];
  headings: { level: number; text: string }[];
  links: ExtractedLink[];
  images: ExtractedImage[];
  wordCount: number;
  htmlSignals: { scriptCount: number; imgCount: number; unclosedTagSuspicion: boolean };
}

const SKIP_TAGS = new Set(['script', 'style', 'noscript', 'template', 'svg']);

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#x?27;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(Number.parseInt(code, 16)));
}

function attrValue(tag: string, name: string): string | null {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  if (!match) return null;
  return decodeEntities(match[2] ?? match[3] ?? match[4] ?? '').trim();
}

export function extractHtml(html: string): ExtractedHtml {
  const result: ExtractedHtml = {
    title: null,
    metaDescription: null,
    metaRobots: null,
    viewport: null,
    canonical: null,
    lang: null,
    h1s: [],
    headings: [],
    links: [],
    images: [],
    wordCount: 0,
    htmlSignals: { scriptCount: 0, imgCount: 0, unclosedTagSuspicion: false },
  };

  const textParts: string[] = [];
  const stack: string[] = [];
  let pos = 0;
  const len = html.length;

  while (pos < len) {
    const lt = html.indexOf('<', pos);
    if (lt === -1) {
      textParts.push(html.slice(pos));
      break;
    }
    if (lt > pos) textParts.push(html.slice(pos, lt));

    const close = html.indexOf('>', lt);
    if (close === -1) break;
    const rawTag = html.slice(lt + 1, close);
    const tagContent = rawTag.replace(/\/$/, '').trim();
    const tagName = (tagContent.split(/\s+/)[0] ?? '').toLowerCase();

    if (tagContent.startsWith('!') || tagContent.startsWith('?')) {
      pos = close + 1;
      continue;
    }

    const isClosing = rawTag.startsWith('/');
    const name = isClosing ? tagName : tagName;

    if (!isClosing && !SKIP_TAGS.has(name)) {
      if (name === 'title') {
        const endTag = html.toLowerCase().indexOf('</title>', close);
        if (endTag !== -1) {
          const value = decodeEntities(html.slice(close + 1, endTag)).trim();
          if (result.title === null) result.title = value || '';
          pos = endTag + 8;
          continue;
        }
      } else if (name === 'meta') {
        const metaName = (
          attrValue(tagContent, 'name') ??
          attrValue(tagContent, 'property') ??
          ''
        ).toLowerCase();
        const content = attrValue(tagContent, 'content');
        if (content !== null) {
          if (metaName === 'description' && result.metaDescription === null) {
            result.metaDescription = content;
          } else if (metaName === 'robots' && result.metaRobots === null) {
            result.metaRobots = content;
          } else if (metaName === 'viewport' && result.viewport === null) {
            result.viewport = content;
          }
        }
      } else if (name === 'link') {
        const rel = (attrValue(tagContent, 'rel') ?? '').toLowerCase();
        const href = attrValue(tagContent, 'href');
        if (rel.split(/\s+/).includes('canonical') && href) result.canonical = href;
      } else if (name === 'html') {
        result.lang = attrValue(tagContent, 'lang');
      } else if (name === 'a') {
        const href = attrValue(tagContent, 'href');
        const relAttr = attrValue(tagContent, 'rel');
        const endTag = html.toLowerCase().indexOf('</a>', close);
        const anchor =
          endTag !== -1
            ? decodeEntities(html.slice(close + 1, endTag).replace(/<[^>]*>/g, ' '))
                .replace(/\s+/g, ' ')
                .trim()
            : '';
        if (
          href !== null &&
          href !== '' &&
          !href.startsWith('#') &&
          !href.startsWith('javascript:')
        ) {
          result.links.push({
            href,
            anchorText: anchor.slice(0, 300),
            rel: relAttr ? relAttr.toLowerCase().split(/\s+/) : [],
          });
        }
        if (endTag !== -1 && endTag > close) {
          pos = endTag + 4;
          continue;
        }
      } else if (name === 'img') {
        result.htmlSignals.imgCount += 1;
        const src = attrValue(tagContent, 'src') ?? attrValue(tagContent, 'data-src');
        if (src) {
          const width = attrValue(tagContent, 'width');
          const height = attrValue(tagContent, 'height');
          result.images.push({
            src,
            alt: attrValue(tagContent, 'alt'),
            width: width && /^\d+$/.test(width) ? Number(width) : null,
            height: height && /^\d+$/.test(height) ? Number(height) : null,
          });
        }
      } else if (/^h[1-6]$/.test(name)) {
        const endTag = html.toLowerCase().indexOf(`</${name}>`, close);
        const text =
          endTag !== -1
            ? decodeEntities(html.slice(close + 1, endTag).replace(/<[^>]*>/g, ' '))
                .replace(/\s+/g, ' ')
                .trim()
            : '';
        const level = Number(name[1]);
        if (name === 'h1') result.h1s.push(text);
        result.headings.push({ level, text });
        if (endTag !== -1 && endTag > close) {
          pos = endTag + name.length + 3;
          continue;
        }
      } else if (name === 'script') {
        result.htmlSignals.scriptCount += 1;
      }
      stack.push(name);
    } else if (isClosing) {
      const openIdx = stack.lastIndexOf(name);
      if (openIdx === -1 && name !== 'br' && name !== 'img' && name !== 'meta' && name !== 'link') {
        result.htmlSignals.unclosedTagSuspicion = true;
      } else if (openIdx !== -1) {
        stack.splice(openIdx, stack.length - openIdx);
      }
    }

    pos = close + 1;
  }

  const visibleText = textParts
    .join(' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  result.wordCount = visibleText ? visibleText.split(' ').length : 0;
  return result;
}

export interface PageAnalysisInput {
  finalUrl: string;
  normalizedUrl: string;
  httpStatus: number;
  contentType: string | null;
  responseTimeMs: number;
  contentSize: number;
  crawlDepth: number;
  html: string | null;
}

/** Per-page SEO issue records produced by the analyzer. */
export interface DetectedIssue {
  issueType: string;
  affectedUrl: string;
  evidence: string;
  recommendation: string;
}

export interface PageAnalysis {
  title: string | null;
  metaDescription: string | null;
  h1: string | null;
  canonicalUrl: string | null;
  robotsDirectives: string[] | null;
  wordCount: number | null;
  isIndexable: boolean | null;
  issues: DetectedIssue[];
  links: ExtractedLink[];
  images: ExtractedImage[];
}

export interface AnalyzerThresholds {
  titleMaxLength: number;
  metaDescriptionMaxLength: number;
  lowWordCount: number;
  slowResponseMs: number;
  largePageSize: number;
  imageOversizeBytes: number;
}

function issue(type: string, url: string, evidence: string, recommendation: string): DetectedIssue {
  return { issueType: type, affectedUrl: url, evidence, recommendation };
}

/**
 * Analyzes one crawled page. Threshold-based heuristics are configurable and
 * documented as heuristics, not official ranking rules. Low word count is a
 * signal to review — it does not by itself mean poor content quality.
 */
export function analyzePage(
  input: PageAnalysisInput,
  thresholds: AnalyzerThresholds,
  robotsBlocked = false,
): PageAnalysis {
  const issues: DetectedIssue[] = [];
  const extracted = input.html !== null ? extractHtml(input.html) : null;
  const directives =
    extracted?.metaRobots !== null && extracted?.metaRobots !== undefined
      ? extracted.metaRobots
          .toLowerCase()
          .split(/[\s,]+/)
          .filter(Boolean)
      : null;
  const isIndexable =
    input.httpStatus >= 200 && input.httpStatus < 300
      ? !(directives?.includes('noindex') ?? false) && !robotsBlocked
      : null;

  if (isIndexable === false && directives?.includes('noindex')) {
    issues.push(
      issue(
        'noindex_page',
        input.normalizedUrl,
        `Robots meta directive: ${extracted?.metaRobots ?? ''}`,
        'Remove the noindex directive if the page should be indexable.',
      ),
    );
  }

  if (input.httpStatus >= 500) {
    issues.push(
      issue(
        'server_error_5xx',
        input.normalizedUrl,
        `HTTP ${input.httpStatus}`,
        'Fix the server error so search engines and users can reach the page.',
      ),
    );
  } else if (input.httpStatus >= 400 && input.httpStatus < 500) {
    issues.push(
      issue(
        'client_error_4xx',
        input.normalizedUrl,
        `HTTP ${input.httpStatus}`,
        'Fix or remove the broken URL and update links pointing to it.',
      ),
    );
  }

  if (extracted) {
    const title = extracted.title;
    if (title === null) {
      issues.push(
        issue(
          'missing_title',
          input.normalizedUrl,
          'No <title> element found',
          'Add a unique, descriptive title.',
        ),
      );
    } else if (title === '') {
      issues.push(
        issue(
          'empty_title',
          input.normalizedUrl,
          '<title> is empty',
          'Add a unique, descriptive title.',
        ),
      );
    } else if (title.length > thresholds.titleMaxLength) {
      issues.push(
        issue(
          'long_title',
          input.normalizedUrl,
          `Title is ${title.length} characters (heuristic limit ${thresholds.titleMaxLength})`,
          'Shorten the title so it is not truncated in results.',
        ),
      );
    }

    const desc = extracted.metaDescription;
    if (desc === null) {
      issues.push(
        issue(
          'missing_meta_description',
          input.normalizedUrl,
          'No meta description found',
          'Add a meta description.',
        ),
      );
    } else if (desc === '') {
      issues.push(
        issue(
          'empty_meta_description',
          input.normalizedUrl,
          'Meta description is empty',
          'Add a meta description.',
        ),
      );
    } else if (desc.length > thresholds.metaDescriptionMaxLength) {
      issues.push(
        issue(
          'long_meta_description',
          input.normalizedUrl,
          `Meta description is ${desc.length} characters (heuristic limit ${thresholds.metaDescriptionMaxLength})`,
          'Shorten the meta description.',
        ),
      );
    }

    if (extracted.canonical !== null) {
      try {
        new URL(extracted.canonical, input.finalUrl);
      } catch {
        issues.push(
          issue(
            'invalid_canonical',
            input.normalizedUrl,
            `Canonical "${extracted.canonical}" is not a valid URL`,
            'Point the canonical link at a valid, absolute URL.',
          ),
        );
      }
    } else if (isIndexable === true) {
      issues.push(
        issue(
          'missing_canonical',
          input.normalizedUrl,
          'No canonical link on an indexable page',
          'Add a canonical link to the preferred URL.',
        ),
      );
    }

    if (extracted.h1s.length === 0) {
      issues.push(
        issue(
          'missing_h1',
          input.normalizedUrl,
          'No <h1> found',
          'Add exactly one descriptive H1.',
        ),
      );
    } else if (extracted.h1s.length > 1) {
      issues.push(
        issue(
          'multiple_h1',
          input.normalizedUrl,
          `${extracted.h1s.length} <h1> elements`,
          'Use a single H1 per page.',
        ),
      );
    } else if (extracted.h1s[0] === '') {
      issues.push(
        issue('empty_h1', input.normalizedUrl, '<h1> is empty', 'Give the H1 meaningful text.'),
      );
    }

    const headingLevels = extracted.headings.map((h) => h.level);
    if (headingLevels.length > 0) {
      for (let i = 1; i < headingLevels.length; i += 1) {
        const prev = headingLevels[i - 1]!;
        const cur = headingLevels[i]!;
        if (cur > prev + 1) {
          issues.push(
            issue(
              'skipped_heading_level',
              input.normalizedUrl,
              `H${prev} followed by H${cur}`,
              'Keep heading levels sequential for a clear outline.',
            ),
          );
          break;
        }
      }
    } else {
      issues.push(
        issue(
          'missing_heading_structure',
          input.normalizedUrl,
          'No headings found',
          'Add a heading outline.',
        ),
      );
    }

    if (extracted.wordCount === 0) {
      issues.push(
        issue(
          'empty_page',
          input.normalizedUrl,
          'No visible text content',
          'Add meaningful content or noindex/remove the page.',
        ),
      );
    } else if (extracted.wordCount < thresholds.lowWordCount) {
      issues.push(
        issue(
          'low_word_count',
          input.normalizedUrl,
          `${extracted.wordCount} words (heuristic threshold ${thresholds.lowWordCount})`,
          'Review the page: thin content is a signal to investigate, not proof of poor quality.',
        ),
      );
    }

    if (!extracted.lang) {
      issues.push(
        issue(
          'missing_language_declaration',
          input.normalizedUrl,
          '<html> has no lang attribute',
          'Declare the page language.',
        ),
      );
    }
    if (!extracted.viewport) {
      issues.push(
        issue(
          'missing_viewport',
          input.normalizedUrl,
          'No viewport meta tag',
          'Add a viewport meta tag for mobile rendering.',
        ),
      );
    }
    if (extracted.htmlSignals.unclosedTagSuspicion) {
      issues.push(
        issue(
          'invalid_html_structure',
          input.normalizedUrl,
          'Mismatched closing tags detected',
          'Fix HTML structure; broken markup can confuse parsers.',
        ),
      );
    }

    for (const img of extracted.images) {
      if (img.alt === null) {
        issues.push(
          issue(
            'image_missing_alt',
            input.normalizedUrl,
            `<img src="${img.src}"> has no alt attribute`,
            'Add an alt attribute (empty alt is acceptable for purely decorative images).',
          ),
        );
      } else if (img.alt === '') {
        issues.push(
          issue(
            'image_empty_alt',
            input.normalizedUrl,
            `<img src="${img.src}"> has empty alt`,
            'Confirm the image is decorative; otherwise add descriptive alt text.',
          ),
        );
      }
      if (img.width === null || img.height === null) {
        issues.push(
          issue(
            'image_missing_dimensions',
            input.normalizedUrl,
            `<img src="${img.src}"> has no explicit width/height`,
            'Set width/height to avoid layout shift.',
          ),
        );
      }
    }
  }

  if (input.responseTimeMs > thresholds.slowResponseMs) {
    issues.push(
      issue(
        'slow_response',
        input.normalizedUrl,
        `Response took ${input.responseTimeMs}ms (heuristic threshold ${thresholds.slowResponseMs})`,
        'Investigate server performance. HTML response time is not a Core Web Vitals measurement.',
      ),
    );
  }
  if (input.contentSize > thresholds.largePageSize) {
    issues.push(
      issue(
        'large_page',
        input.normalizedUrl,
        `Document size ${input.contentSize} bytes`,
        'Reduce page weight where possible.',
      ),
    );
  }

  return {
    title: extracted?.title ?? null,
    metaDescription: extracted?.metaDescription ?? null,
    h1: extracted?.h1s[0] ?? null,
    canonicalUrl: extracted?.canonical ?? null,
    robotsDirectives: directives,
    wordCount: extracted?.wordCount ?? null,
    isIndexable,
    issues,
    links: extracted?.links ?? [],
    images: extracted?.images ?? [],
  };
}

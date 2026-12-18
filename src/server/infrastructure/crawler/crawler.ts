/**
 * Site crawler (Phase 5).
 *
 * Fetches a single URL through CrawlerSecurityService with `redirect: manual`
 * (every hop validated), response-size caps, timeouts, and non-HTML
 * rejection. The actual network function is injected so tests use local
 * fixtures and the Workers runtime uses `fetch`. The crawler never follows
 * redirects automatically, never executes scripts, never submits forms and
 * never authenticates against the target.
 */

import {
  CrawlBlockedError,
  DEFAULT_MAX_REDIRECTS,
  validateCrawlUrl,
  validateRedirectHop,
  type UrlValidationOptions,
} from '@/server/domain/crawler-security';

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export interface CrawlLimits {
  maxRedirects: number;
  maxResponseBytes: number;
  timeoutMs: number;
}

export const DEFAULT_CRAWL_LIMITS: CrawlLimits = {
  maxRedirects: DEFAULT_MAX_REDIRECTS,
  maxResponseBytes: 3_000_000,
  timeoutMs: 20_000,
};

export interface CrawlResult {
  requestedUrl: string;
  finalUrl: string;
  status: number;
  contentType: string | null;
  bodyText: string | null;
  responseTimeMs: number;
  contentSize: number;
  redirectChain: string[];
  blocked: null;
}

const HTML_TYPES = /text\/html|application\/xhtml\+xml/i;

function isGzipBody(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer.slice(0, 2));
  return bytes[0] === 0x1f && bytes[1] === 0x8b;
}

async function gunzip(buffer: ArrayBuffer): Promise<string> {
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  const text = await new Response(stream).text();
  return text;
}

export class SiteCrawler {
  constructor(
    private readonly fetchFn: FetchFn,
    private readonly limits: CrawlLimits = DEFAULT_CRAWL_LIMITS,
  ) {}

  /**
   * Fetches and returns one page. Throws CrawlBlockedError when security
   * validation or a crawl limit stops the request.
   */
  async crawlPage(rawUrl: string, security: UrlValidationOptions = {}): Promise<CrawlResult> {
    let currentUrl = await validateCrawlUrl(rawUrl, security);
    const redirectChain: string[] = [];
    const startedAt = Date.now();

    for (let hop = 0; hop <= this.limits.maxRedirects; hop += 1) {
      const response = await this.fetchWithTimeout(currentUrl);

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new CrawlBlockedError(
            'redirect_blocked',
            `Redirect ${response.status} without Location header`,
          );
        }
        redirectChain.push(currentUrl);
        if (hop === this.limits.maxRedirects) {
          throw new CrawlBlockedError(
            'redirect_depth',
            `More than ${this.limits.maxRedirects} redirects`,
          );
        }
        currentUrl = await validateRedirectHop(currentUrl, location, security);
        continue;
      }

      const contentType = response.headers.get('content-type');
      if (contentType && !HTML_TYPES.test(contentType)) {
        throw new CrawlBlockedError('non_html_content', `Content-Type ${contentType} is not HTML`);
      }

      const declaredLength = Number(response.headers.get('content-length') ?? '0');
      if (declaredLength > this.limits.maxResponseBytes) {
        throw new CrawlBlockedError(
          'response_too_large',
          `Response exceeds ${this.limits.maxResponseBytes} bytes`,
        );
      }

      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > this.limits.maxResponseBytes) {
        throw new CrawlBlockedError(
          'response_too_large',
          `Response exceeds ${this.limits.maxResponseBytes} bytes`,
        );
      }

      const bodyText = isGzipBody(buffer)
        ? await gunzip(buffer)
        : new TextDecoder('utf-8', { fatal: false }).decode(buffer);

      return {
        requestedUrl: rawUrl,
        finalUrl: currentUrl,
        status: response.status,
        contentType: contentType ?? null,
        bodyText,
        responseTimeMs: Date.now() - startedAt,
        contentSize: buffer.byteLength,
        redirectChain,
        blocked: null,
      };
    }

    throw new CrawlBlockedError('redirect_depth', 'Redirect limit exceeded');
  }

  /**
   * Lightweight link verification: GET (HEAD is unreliable across origins),
   * following redirects through the same validation, discarding the body.
   * Returns the HTTP status of the final hop or throws CrawlBlockedError for
   * security blocks (treated as "unreachable" by callers, not a crash).
   */
  async checkLink(rawUrl: string, security: UrlValidationOptions = {}): Promise<number> {
    let currentUrl = await validateCrawlUrl(rawUrl, security);
    for (let hop = 0; hop <= this.limits.maxRedirects; hop += 1) {
      const response = await this.fetchWithTimeout(currentUrl);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) return response.status;
        if (hop === this.limits.maxRedirects) return response.status;
        currentUrl = await validateRedirectHop(currentUrl, location, security);
        continue;
      }
      await response.arrayBuffer().catch(() => new ArrayBuffer(0));
      return response.status;
    }
    throw new CrawlBlockedError('redirect_depth', 'Redirect limit exceeded');
  }

  private async fetchWithTimeout(url: string): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.limits.timeoutMs);
    try {
      return await this.fetchFn(url, {
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'user-agent': 'OpenSeoTrackerSiteAudit/1.0 (+https://openseotracker.example/bot)',
        },
      });
    } catch (error) {
      if (error instanceof CrawlBlockedError) throw error;
      throw new CrawlBlockedError('crawl_timeout', `Request to ${url} failed or timed out`);
    } finally {
      clearTimeout(timer);
    }
  }
}

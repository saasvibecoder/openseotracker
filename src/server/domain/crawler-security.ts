/**
 * Crawler security (Phase 5).
 *
 * Every outbound URL the site-audit crawler may touch passes through this
 * module before a connection is attempted. It enforces:
 *
 * - scheme allowlist (http/https only)
 * - no embedded credentials
 * - port allowlist
 * - rejection of loopback / private / link-local / multicast / reserved /
 *   unspecified IP literals and cloud metadata endpoints
 * - DNS resolution checks against an injected resolver (all resolved IPs must
 *   be public) to mitigate DNS rebinding
 * - manual redirect validation: each hop is re-validated independently
 *
 * SECURITY LIMITATION (documented, not hidden): validating DNS before an
 * ordinary `fetch` does not fully protect against DNS rebinding, because the
 * runtime may resolve the hostname a second time at connection time. True
 * protection requires an egress proxy or runtime pinning the connection to
 * the validated IP. Cloudflare Workers do not expose such an egress control
 * to user code, so this module applies defense in depth (literal-IP checks,
 * resolver checks, per-hop validation, host allowlists) and the residual
 * risk is documented in Doc/SECURITY.md. No claim of complete SSRF
 * protection is made.
 */

import { ValidationError } from '@/server/domain/errors';

export type IpClass =
  | 'public'
  | 'loopback'
  | 'private'
  | 'linklocal'
  | 'multicast'
  | 'reserved'
  | 'unspecified'
  | 'metadata';

export type CrawlBlockCode =
  | 'invalid_url'
  | 'disallowed_scheme'
  | 'embedded_credentials'
  | 'disallowed_port'
  | 'private_network'
  | 'metadata_endpoint'
  | 'dns_private'
  | 'redirect_blocked'
  | 'redirect_depth'
  | 'non_html_content'
  | 'response_too_large'
  | 'crawl_timeout';

export class CrawlBlockedError extends ValidationError {
  readonly code: CrawlBlockCode;

  constructor(code: CrawlBlockCode, message: string) {
    super(message);
    this.name = 'CrawlBlockedError';
    this.code = code;
  }
}

export const ALLOWED_SCHEMES = new Set(['http:', 'https:']);
export const ALLOWED_PORTS = new Set([80, 443, 8080, 8443]);
export const METADATA_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.com',
  'metadata.oraclecloud.com',
  '100.100.100.200',
]);
export const DEFAULT_MAX_REDIRECTS = 5;

export function classifyIpv4(ip: string): IpClass {
  const parts = ip.split('.').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) {
    return 'reserved';
  }
  const [a, b] = parts as [number, number, number, number];
  if (a === 0) return 'unspecified';
  if (a === 10) return 'private';
  if (a === 127) return 'loopback';
  if (a === 169 && b === 254) return ip === '169.254.169.254' ? 'metadata' : 'linklocal';
  if (a === 172 && b >= 16 && b <= 31) return 'private';
  if (a === 192 && b === 168) return 'private';
  if (a === 100 && b >= 64 && b <= 127) return 'reserved';
  if (a === 192 && b === 0) return 'reserved';
  if (a === 198 && (b === 18 || b === 19)) return 'reserved';
  if (a === 198 && b === 51 && parts[2] === 100) return 'reserved';
  if (a === 203 && b === 0 && parts[2] === 113) return 'reserved';
  if (a === 224) return 'multicast';
  if (a >= 224) return 'reserved';
  return 'public';
}

export function classifyIpv6(ip: string): IpClass {
  const lower = ip.toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return classifyIpv4(mapped[1]!);
  // Hex-form IPv4-mapped address, e.g. ::ffff:a00:1 for 10.0.0.1.
  const hexMapped = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const high = Number.parseInt(hexMapped[1]!, 16);
    const low = Number.parseInt(hexMapped[2]!, 16);
    return classifyIpv4(`${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`);
  }
  if (lower === '::' || lower === '::1') return lower === '::1' ? 'loopback' : 'unspecified';
  if (
    lower.startsWith('fe8') ||
    lower.startsWith('fe9') ||
    lower.startsWith('fea') ||
    lower.startsWith('feb')
  ) {
    return 'linklocal';
  }
  if (lower.startsWith('fc') || lower.startsWith('fd')) return 'private';
  if (lower.startsWith('ff')) return 'multicast';
  if (lower.startsWith('64:ff9b:')) return 'reserved';
  if (lower.startsWith('100:')) return 'reserved';
  if (lower.startsWith('2001:db8:')) return 'reserved';
  return 'public';
}

export function classifyIp(ip: string): IpClass {
  return ip.includes(':') ? classifyIpv6(ip) : classifyIpv4(ip);
}

function assertIpIsPublic(ip: string, what: string): void {
  const cls = classifyIp(ip);
  if (cls === 'public') return;
  if (cls === 'metadata') {
    throw new CrawlBlockedError(
      'metadata_endpoint',
      `${what} resolves to a cloud metadata endpoint`,
    );
  }
  throw new CrawlBlockedError(
    'private_network',
    `${what} resolves to a non-public address (${cls})`,
  );
}

export interface UrlValidationOptions {
  /** DNS resolver; when provided every resolved IP must be public. */
  resolveDns?: (hostname: string) => Promise<string[]>;
}

/**
 * Validates and normalizes a candidate URL. Throws CrawlBlockedError (a
 * ValidationError subclass) with a stable code when the URL must not be
 * fetched. Returns the normalized absolute URL string.
 */
export async function validateCrawlUrl(
  raw: string,
  options: UrlValidationOptions = {},
): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new CrawlBlockedError('invalid_url', 'URL could not be parsed');
  }

  if (!ALLOWED_SCHEMES.has(parsed.protocol)) {
    throw new CrawlBlockedError('disallowed_scheme', `Scheme ${parsed.protocol} is not allowed`);
  }
  if (parsed.username || parsed.password) {
    throw new CrawlBlockedError(
      'embedded_credentials',
      'URLs with embedded credentials are rejected',
    );
  }
  if (parsed.port && !ALLOWED_PORTS.has(Number(parsed.port))) {
    throw new CrawlBlockedError('disallowed_port', `Port ${parsed.port} is not allowed`);
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (METADATA_HOSTS.has(host)) {
    throw new CrawlBlockedError('metadata_endpoint', 'Cloud metadata endpoints are rejected');
  }
  if (host === 'localhost' || host.endsWith('.localhost')) {
    throw new CrawlBlockedError('private_network', 'Loopback hostnames are rejected');
  }

  const isIpLiteral = /^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.includes(':');
  if (isIpLiteral) {
    assertIpIsPublic(host, 'URL host');
  }

  if (options.resolveDns) {
    const ips = await options.resolveDns(host);
    if (!ips || ips.length === 0) {
      throw new CrawlBlockedError('dns_private', 'DNS resolution returned no addresses');
    }
    for (const ip of ips) assertIpIsPublic(ip, `DNS for ${host}`);
  }

  parsed.hash = '';
  return parsed.toString();
}

/**
 * Validates one redirect hop. The caller must fetch with `redirect: 'manual'`
 * and pass each `Location` value here before following it.
 */
export async function validateRedirectHop(
  currentUrl: string,
  locationHeader: string,
  options: UrlValidationOptions = {},
): Promise<string> {
  let next: URL;
  try {
    next = new URL(locationHeader, currentUrl);
  } catch {
    throw new CrawlBlockedError('redirect_blocked', 'Invalid redirect target');
  }
  return validateCrawlUrl(next.toString(), options);
}

// --- robots.txt -------------------------------------------------------------

export interface RobotsRules {
  /** True when robots.txt could not be retrieved or parsed (treated as allow-all, recorded as error). */
  unreachable: boolean;
  error?: string;
  crawlDelaySeconds: number | null;
  /** Path prefixes disallowed for our user-agent (or `*`). */
  disallow: string[];
  /** Path prefixes explicitly allowed (longest match wins per robots spec). */
  allow: string[];
  sitemaps: string[];
}

const EMPTY_RULES: RobotsRules = {
  unreachable: true,
  crawlDelaySeconds: null,
  disallow: [],
  allow: [],
  sitemaps: [],
};

/**
 * Parses robots.txt content into rules applicable to the given user-agent
 * token. Only `Disallow`, `Allow`, `Crawl-delay` and `Sitemap` directives are
 * interpreted. robots.txt is a crawl POLITENESS mechanism, never an SSRF or
 * authorization control — that boundary lives in CrawlerSecurityService.
 */
export function parseRobotsTxt(content: string, userAgentToken: string): RobotsRules {
  const lines = content.split(/\r?\n/).slice(0, 5000);
  const sitemaps: string[] = [];
  const groups: { agents: string[]; disallow: string[]; allow: string[]; delay: number | null }[] =
    [];
  let current: (typeof groups)[number] | null = null;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const directive = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();

    if (directive === 'sitemap') {
      if (value) sitemaps.push(value);
      continue;
    }
    if (directive === 'user-agent') {
      if (
        !current ||
        current.disallow.length > 0 ||
        current.allow.length > 0 ||
        current.delay !== null
      ) {
        current = { agents: [], disallow: [], allow: [], delay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      continue;
    }
    if (!current) continue;
    if (directive === 'disallow') {
      if (value) current.disallow.push(value);
    } else if (directive === 'allow') {
      if (value) current.allow.push(value);
    } else if (directive === 'crawl-delay') {
      const n = Number.parseFloat(value);
      if (Number.isFinite(n) && n >= 0 && n <= 60) current.delay = Math.round(n);
    }
  }

  const token = userAgentToken.toLowerCase();
  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && token.includes(a)));
  const wildcard = groups.filter((g) => g.agents.includes('*'));
  const applicable = specific.length > 0 ? specific : wildcard;

  const rules: RobotsRules = {
    unreachable: false,
    crawlDelaySeconds: applicable.reduce<number | null>(
      (acc, g) => (g.delay !== null && (acc === null || g.delay > acc) ? g.delay : acc),
      null,
    ),
    disallow: applicable.flatMap((g) => g.disallow),
    allow: applicable.flatMap((g) => g.allow),
    sitemaps,
  };
  return rules;
}

/** Longest-match robots evaluation (Allow/Disallow prefix rules). */
export function isAllowedByRobots(url: string, rules: RobotsRules): boolean {
  if (rules.unreachable) return true;
  let path: string;
  try {
    const parsed = new URL(url);
    path = `${parsed.pathname}${parsed.search}`;
  } catch {
    return false;
  }
  const matchLen = (prefix: string): number =>
    path.startsWith(prefix) || `${path}/`.startsWith(prefix) ? prefix.length : -1;

  let bestAllow = -1;
  for (const a of rules.allow) {
    const len = matchLen(a);
    if (len > bestAllow) bestAllow = len;
  }
  let bestDisallow = -1;
  for (const d of rules.disallow) {
    const len = matchLen(d);
    if (len > bestDisallow) bestDisallow = len;
  }
  if (bestDisallow === -1) return true;
  return bestAllow >= bestDisallow;
}

export function emptyRobotsRules(error: string): RobotsRules {
  return { ...EMPTY_RULES, error };
}

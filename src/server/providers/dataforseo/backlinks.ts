import { z } from 'zod';
import { normalizeDomain } from '../../domain/rank-detection';
import type {
  AnchorTextsInput,
  BacklinkCompetitorsInput,
  BacklinkRecordsInput,
  BacklinkStatusType,
  BacklinkSummaryInput,
  BacklinkTimeseriesInput,
  DomainIntersectionInput,
  NormalizedAnchor,
  NormalizedAnchorPage,
  NormalizedBacklinkCompetitor,
  NormalizedBacklinkPage,
  NormalizedBacklinkRecord,
  NormalizedBacklinkSummary,
  NormalizedDomainIntersectionItem,
  NormalizedNewLostPoint,
  NormalizedPageIntersectionItem,
  NormalizedReferringDomain,
  NormalizedReferringDomainPage,
  NormalizedTimeseriesPoint,
  PageIntersectionInput,
  ReferringDomainsInput,
} from '../types';

/**
 * DataForSEO Backlinks API v3 adapters.
 *
 * Endpoint semantics verified against the official docs
 * (docs.dataforseo.com/v3/backlinks-*-live). Schemas are permissive where
 * the API is: fields the provider does not return stay null and are never
 * defaulted to zero. Raw item payloads are preserved alongside normalized
 * fields so nothing provider-reported is lost.
 */

const nullableNumber = z.number().nullable().optional();
const nullableString = z.string().nullable().optional();
const nullableBool = z.boolean().nullable().optional();

const distributionSchema = z.record(z.string(), z.number()).nullable().optional();

export const backlinkSummarySchema = z.object({
  target: nullableString,
  backlinks: nullableNumber,
  referring_domains: nullableNumber,
  referring_main_domains: nullableNumber,
  referring_pages: nullableNumber,
  referring_ips: nullableNumber,
  referring_subnets: nullableNumber,
  new_backlinks: nullableNumber,
  lost_backlinks: nullableNumber,
  // DataForSEO spells these fields with double R in some responses.
  new_reffering_domains: nullableNumber,
  lost_reffering_domains: nullableNumber,
  new_referring_domains: nullableNumber,
  lost_referring_domains: nullableNumber,
  broken_backlinks: nullableNumber,
  broken_pages: nullableNumber,
  rank: nullableNumber,
  backlinks_spam_score: nullableNumber,
  crawled_pages: nullableNumber,
  referring_links_types: distributionSchema,
  referring_links_flags: distributionSchema,
  referring_links_tld: distributionSchema,
  referring_links_platform_types: distributionSchema,
  referring_links_semantic_locations: distributionSchema,
  dofollow: nullableNumber,
  nofollow: nullableNumber,
  info: z
    .object({
      target_spam_score: nullableNumber,
    })
    .partial()
    .optional(),
});

export const backlinkItemSchema = z
  .object({
    type: nullableString,
    url_from: nullableString,
    domain_from: nullableString,
    url_to: nullableString,
    anchor: nullableString,
    text_post: nullableString,
    dofollow: nullableBool,
    rank: nullableNumber,
    page_from_rank: nullableNumber,
    domain_from_rank: nullableNumber,
    backlink_spam_score: nullableNumber,
    is_new: nullableBool,
    is_lost: nullableBool,
    is_broken: nullableBool,
    semantic_location: nullableString,
    links_count: nullableNumber,
    page_from_title: nullableString,
    domain_from_country: nullableString,
    first_seen: nullableString,
    prev_seen: nullableString,
    last_seen: nullableString,
  })
  .passthrough();

export const backlinksResultSchema = z.object({
  target: nullableString,
  total_count: nullableNumber,
  items_count: nullableNumber,
  items: z.array(backlinkItemSchema).nullable().optional(),
});

export const referringDomainItemSchema = z
  .object({
    domain: nullableString,
    rank: nullableNumber,
    backlinks: nullableNumber,
    referring_pages: nullableNumber,
    referring_domains: nullableNumber,
    dofollow: nullableNumber,
    nofollow: nullableNumber,
    backlink_spam_score: nullableNumber,
    first_seen: nullableString,
    last_seen: nullableString,
    country: nullableString,
    tld_from: nullableString,
    domain_from_platform_type: z.array(z.string()).nullable().optional(),
  })
  .passthrough();

export const anchorItemSchema = z
  .object({
    anchor: nullableString,
    backlinks: nullableNumber,
    referring_domains: nullableNumber,
    referring_pages: nullableNumber,
    dofollow: nullableNumber,
    nofollow: nullableNumber,
    rank: nullableNumber,
    first_seen: nullableString,
    last_seen: nullableString,
  })
  .passthrough();

export const listResultSchema = z.object({
  target: nullableString,
  total_count: nullableNumber,
  items_count: nullableNumber,
  items: z.array(z.record(z.string(), z.unknown())).nullable().optional(),
});

export const competitorItemSchema = z
  .object({
    domain: nullableString,
    rank: nullableNumber,
    intersects_target: nullableNumber,
    backlinks: nullableNumber,
    first_seen: nullableString,
  })
  .passthrough();

export const intersectionItemSchema = z.record(z.string(), z.unknown());

export const timeseriesItemSchema = z
  .object({
    date: nullableString,
    backlinks: nullableNumber,
    referring_domains: nullableNumber,
    new_backlinks: nullableNumber,
    lost_backlinks: nullableNumber,
    new_referring_domains: nullableNumber,
    lost_referring_domains: nullableNumber,
    new_reffering_domains: nullableNumber,
    lost_reffering_domains: nullableNumber,
  })
  .passthrough();

export type BacklinksResultRaw = z.infer<typeof backlinksResultSchema>;

function countOf(value: number | null | undefined): number | null {
  return typeof value === 'number' ? value : null;
}

function distribution(value: unknown): Record<string, number> {
  const parsed = z.record(z.string(), z.number()).safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}

function normalizedDomainOf(domain: string | null | undefined): string | null {
  if (!domain) return null;
  return normalizeDomain(domain);
}

function firstString(...values: (string | null | undefined)[]): string | null {
  for (const value of values) {
    if (typeof value === 'string' && value.length > 0) return value;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Request builders
// ---------------------------------------------------------------------------

const MAX_BACKLINKS_LIMIT = 1000;

/** Thrown when a backlinks endpoint response does not match the documented shape. */
export class ProviderShapeError extends Error {
  constructor(endpoint: string) {
    super(`DataForSEO ${endpoint} result did not match the expected shape`);
    this.name = 'ProviderShapeError';
  }
}

export function buildCommonBacklinkParams(input: {
  target: string;
  includeSubdomains?: boolean;
  includeIndirectLinks?: boolean;
  backlinkStatusType?: BacklinkStatusType;
  excludeInternalBacklinks?: boolean;
}): Record<string, unknown> {
  const body: Record<string, unknown> = { target: input.target };
  if (input.includeSubdomains !== undefined) {
    body.include_subdomains = input.includeSubdomains;
  }
  if (input.includeIndirectLinks !== undefined) {
    body.include_indirect_links = input.includeIndirectLinks;
  }
  if (input.backlinkStatusType !== undefined) {
    body.backlinks_status_type = input.backlinkStatusType;
  }
  if (input.excludeInternalBacklinks !== undefined) {
    body.exclude_internal_backlinks = input.excludeInternalBacklinks;
  }
  return body;
}

export function backlinkSummaryRequest(input: BacklinkSummaryInput): Record<string, unknown> {
  return buildCommonBacklinkParams(input);
}

export function backlinksRequest(input: BacklinkRecordsInput): Record<string, unknown> {
  const body = buildCommonBacklinkParams(input);
  const limit = Math.min(input.limit ?? 100, MAX_BACKLINKS_LIMIT);
  body.limit = limit;
  if (input.offset !== undefined && input.offset > 0) body.offset = input.offset;
  const filters: unknown[] = [];
  if (input.statusFilter === 'new') {
    filters.push(['is_new', '=', true]);
  } else if (input.statusFilter === 'lost') {
    filters.push(['is_lost', '=', true]);
  }
  if (input.targetDomainFilter) {
    filters.push(['domain_from', '=', input.targetDomainFilter]);
  }
  if (filters.length === 1) {
    body.filters = filters[0];
  } else if (filters.length > 1) {
    const combined: unknown[] = [];
    filters.forEach((filter, index) => {
      if (index > 0) combined.push('and');
      combined.push(filter);
    });
    body.filters = combined;
  }
  return body;
}

export function referringDomainsRequest(input: ReferringDomainsInput): Record<string, unknown> {
  const body = buildCommonBacklinkParams(input);
  body.limit = Math.min(input.limit ?? 100, MAX_BACKLINKS_LIMIT);
  if (input.offset !== undefined && input.offset > 0) body.offset = input.offset;
  return body;
}

export function anchorsRequest(input: AnchorTextsInput): Record<string, unknown> {
  const body = buildCommonBacklinkParams(input);
  body.limit = Math.min(input.limit ?? 100, MAX_BACKLINKS_LIMIT);
  if (input.offset !== undefined && input.offset > 0) body.offset = input.offset;
  return body;
}

export function backlinkCompetitorsRequest(
  input: BacklinkCompetitorsInput,
): Record<string, unknown> {
  return {
    target: input.target,
    limit: Math.min(input.limit ?? 20, MAX_BACKLINKS_LIMIT),
  };
}

export function domainIntersectionRequest(input: DomainIntersectionInput): Record<string, unknown> {
  const targets: Record<string, string> = {};
  input.targets.forEach((target, index) => {
    targets[String(index + 1)] = target;
  });
  const body: Record<string, unknown> = {
    targets,
    limit: Math.min(input.limit ?? 100, MAX_BACKLINKS_LIMIT),
    include_subdomains: input.includeSubdomains ?? false,
    exclude_internal_backlinks: input.excludeInternalBacklinks ?? true,
  };
  if (input.excludeTargets && input.excludeTargets.length > 0) {
    body.exclude_targets = input.excludeTargets;
  }
  return body;
}

export function pageIntersectionRequest(input: PageIntersectionInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    targets: input.targets,
    limit: Math.min(input.limit ?? 100, MAX_BACKLINKS_LIMIT),
    include_subdomains: input.includeSubdomains ?? false,
    exclude_internal_backlinks: input.excludeInternalBacklinks ?? true,
  };
  return body;
}

export function timeseriesRequest(input: BacklinkTimeseriesInput): Record<string, unknown> {
  return {
    target: input.target,
    date_from: input.dateFrom,
    date_to: input.dateTo,
    group_range: input.groupRange,
  };
}

// ---------------------------------------------------------------------------
// Normalizers
// ---------------------------------------------------------------------------

export function normalizeBacklinkSummary(
  raw: Record<string, unknown>,
  target: string,
): NormalizedBacklinkSummary {
  const parsed = backlinkSummarySchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProviderShapeError('backlinks/summary/live');
  }
  const data = parsed.data;
  const flags = distribution(data.referring_links_flags);
  return {
    target: firstString(data.target, target) ?? target,
    backlinks: countOf(data.backlinks),
    referringDomains: countOf(data.referring_domains),
    referringMainDomains: countOf(data.referring_main_domains),
    referringPages: countOf(data.referring_pages),
    referringIps: countOf(data.referring_ips),
    referringSubnets: countOf(data.referring_subnets),
    dofollowBacklinks: countOf(data.dofollow),
    nofollowBacklinks: countOf(data.nofollow),
    brokenBacklinks: countOf(data.broken_backlinks),
    brokenPages: countOf(data.broken_pages),
    newBacklinks: countOf(data.new_backlinks),
    lostBacklinks: countOf(data.lost_backlinks),
    newReferringDomains: countOf(data.new_referring_domains) ?? countOf(data.new_reffering_domains),
    lostReferringDomains:
      countOf(data.lost_referring_domains) ?? countOf(data.lost_reffering_domains),
    backlinkRank: countOf(data.rank),
    backlinkSpamScore: countOf(data.backlinks_spam_score),
    targetSpamScore: countOf(data.info?.target_spam_score),
    linkTypes: distribution(data.referring_links_types),
    linkFlags: flags,
    tldDistribution: distribution(data.referring_links_tld),
    platformTypes: distribution(data.referring_links_platform_types),
    semanticLocations: distribution(data.referring_links_semantic_locations),
    crawledPages: countOf(data.crawled_pages),
  };
}

function requireString(value: string | null | undefined, field: string): string {
  if (typeof value === 'string' && value.length > 0) return value;
  throw new ProviderShapeError(`${field} is missing from the provider response`);
}

export function normalizeBacklinkRecord(
  raw: Record<string, unknown>,
): NormalizedBacklinkRecord | null {
  const parsed = backlinkItemSchema.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  const sourceUrl = requireString(data.url_from, 'url_from');
  const sourceDomain = normalizedDomainOf(data.domain_from) ?? normalizedDomainOf(sourceUrl);
  if (!sourceDomain) return null;
  return {
    sourceUrl,
    sourceDomain,
    targetUrl: firstString(data.url_to) ?? '',
    anchorText: data.anchor ?? null,
    linkType: data.type ?? null,
    linkAttributes: null,
    dofollow: data.dofollow ?? null,
    backlinkRank: countOf(data.rank),
    pageFromRank: countOf(data.page_from_rank),
    domainFromRank: countOf(data.domain_from_rank),
    spamScore: countOf(data.backlink_spam_score),
    semanticLocation: data.semantic_location ?? null,
    isNew: data.is_new ?? null,
    isLost: data.is_lost ?? null,
    isBroken: data.is_broken ?? null,
    firstSeen: data.first_seen ?? null,
    lastSeen: data.last_seen ?? null,
    raw,
  };
}

export function normalizeBacklinkPage(
  raw: Record<string, unknown>,
  fallbackTarget: string,
): NormalizedBacklinkPage {
  const parsed = backlinksResultSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProviderShapeError('backlinks/backlinks/live');
  }
  const items = parsed.data.items ?? [];
  const normalized = items
    .map((item) => normalizeBacklinkRecord(item as Record<string, unknown>))
    .filter((item): item is NormalizedBacklinkRecord => item !== null);
  const total = countOf(parsed.data.total_count);
  const itemsCount = countOf(parsed.data.items_count) ?? normalized.length;
  return {
    target: firstString(parsed.data.target, fallbackTarget) ?? fallbackTarget,
    total,
    nextOffset:
      total !== null && total > itemsCount
        ? itemsCount
        : total === null && normalized.length > 0
          ? itemsCount
          : null,
    items: normalized,
  };
}

export function normalizeReferringDomainsPage(
  raw: Record<string, unknown>,
  fallbackTarget: string,
): NormalizedReferringDomainPage {
  const parsed = listResultSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProviderShapeError('backlinks/referring_domains/live');
  }
  const items = parsed.data.items ?? [];
  const normalized: NormalizedReferringDomain[] = [];
  for (const item of items) {
    const parsedItem = referringDomainItemSchema.safeParse(item);
    if (!parsedItem.success) continue;
    const data = parsedItem.data;
    const domain = requireString(data.domain, 'domain');
    const normalizedDomain = normalizedDomainOf(domain);
    if (!normalizedDomain) continue;
    const platform = data.domain_from_platform_type;
    normalized.push({
      domain,
      normalizedDomain,
      domainRank: countOf(data.rank),
      backlinksCount: countOf(data.backlinks),
      referringPagesCount: countOf(data.referring_pages),
      dofollowCount: countOf(data.dofollow),
      nofollowCount: countOf(data.nofollow),
      spamScore: countOf(data.backlink_spam_score),
      country: data.country ?? null,
      tld: data.tld_from ?? null,
      platformType: Array.isArray(platform) && platform.length > 0 ? platform[0]! : null,
      firstSeen: data.first_seen ?? null,
      lastSeen: data.last_seen ?? null,
      raw: item,
    });
  }
  const total = countOf(parsed.data.total_count);
  const itemsCount = countOf(parsed.data.items_count) ?? normalized.length;
  return {
    target: firstString(parsed.data.target, fallbackTarget) ?? fallbackTarget,
    total,
    nextOffset: total !== null && total > itemsCount ? itemsCount : null,
    items: normalized,
  };
}

export function normalizeAnchorsPage(
  raw: Record<string, unknown>,
  fallbackTarget: string,
): NormalizedAnchorPage {
  const parsed = listResultSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ProviderShapeError('backlinks/anchors/live');
  }
  const items = parsed.data.items ?? [];
  const normalized: NormalizedAnchor[] = [];
  for (const item of items) {
    const parsedItem = anchorItemSchema.safeParse(item);
    if (!parsedItem.success) continue;
    const data = parsedItem.data;
    const anchor = data.anchor ?? '';
    normalized.push({
      anchorText: anchor,
      backlinksCount: countOf(data.backlinks),
      referringDomainsCount: countOf(data.referring_domains),
      referringPagesCount: countOf(data.referring_pages),
      dofollowCount: countOf(data.dofollow),
      nofollowCount: countOf(data.nofollow),
      firstSeen: data.first_seen ?? null,
      lastSeen: data.last_seen ?? null,
      rank: countOf(data.rank),
      raw: item,
    });
  }
  const total = countOf(parsed.data.total_count);
  const itemsCount = countOf(parsed.data.items_count) ?? normalized.length;
  return {
    target: firstString(parsed.data.target, fallbackTarget) ?? fallbackTarget,
    total,
    nextOffset: total !== null && total > itemsCount ? itemsCount : null,
    items: normalized,
  };
}

export function normalizeBacklinkCompetitors(
  result: Record<string, unknown>[],
): NormalizedBacklinkCompetitor[] {
  const normalized: NormalizedBacklinkCompetitor[] = [];
  for (const item of result) {
    const parsedItem = competitorItemSchema.safeParse(item);
    if (!parsedItem.success) continue;
    const data = parsedItem.data;
    const domain = requireString(data.domain, 'domain');
    const normalizedDomain = normalizedDomainOf(domain);
    if (!normalizedDomain) continue;
    normalized.push({
      domain,
      normalizedDomain,
      competitorRank: countOf(data.rank),
      intersectingReferringDomains: countOf(data.intersects_target),
      backlinks: countOf(data.backlinks),
      providerDataDate: data.first_seen ?? null,
      raw: item,
    });
  }
  return normalized;
}

/** DataForSEO intersection items are keyed maps: target counts under "1"/"2". */
function extractTargetCounts(
  item: Record<string, unknown>,
  targetCount: number,
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (let index = 1; index <= targetCount; index += 1) {
    const value = item[String(index)];
    if (typeof value === 'number') counts[String(index)] = value;
  }
  return counts;
}

export function normalizeDomainIntersection(
  result: Record<string, unknown>[],
  targetCount: number,
): NormalizedDomainIntersectionItem[] {
  const normalized: NormalizedDomainIntersectionItem[] = [];
  const seen = new Set<string>();
  for (const item of result) {
    const domain = typeof item.domain === 'string' ? item.domain : null;
    if (!domain) continue;
    const normalizedDomain = normalizedDomainOf(domain);
    if (!normalizedDomain || seen.has(normalizedDomain)) continue;
    seen.add(normalizedDomain);
    normalized.push({
      domain,
      normalizedDomain,
      domainRank: countOf(item.rank as number | undefined),
      targetBacklinkCounts: extractTargetCounts(item, targetCount),
      firstSeen: firstString(item.first_seen as string | undefined),
      lastSeen: firstString(item.last_seen as string | undefined),
      raw: item,
    });
  }
  return normalized;
}

interface IntersectionTargetLink {
  targetUrl: string | null;
  anchorText: string | null;
  dofollow: boolean | null;
}

export function normalizePageIntersection(
  result: Record<string, unknown>[],
  targetCount: number,
): NormalizedPageIntersectionItem[] {
  const normalized: NormalizedPageIntersectionItem[] = [];
  const seen = new Set<string>();
  for (const item of result) {
    const first = item['1'] as Record<string, unknown> | undefined;
    const domain = firstString(
      typeof first?.domain_from === 'string' ? first.domain_from : undefined,
    );
    if (!domain) continue;
    const normalizedDomain = normalizedDomainOf(domain);
    if (!normalizedDomain || seen.has(normalizedDomain)) continue;
    seen.add(normalizedDomain);
    const targetLinks: Record<string, IntersectionTargetLink> = {};
    for (let index = 1; index <= targetCount; index += 1) {
      const entry = item[String(index)] as Record<string, unknown> | undefined;
      if (!entry) continue;
      targetLinks[String(index)] = {
        targetUrl: typeof entry.url_to === 'string' ? entry.url_to : null,
        anchorText: typeof entry.anchor === 'string' ? entry.anchor : null,
        dofollow: typeof entry.dofollow === 'boolean' ? entry.dofollow : null,
      };
    }
    normalized.push({
      domain,
      normalizedDomain,
      sourceUrl: typeof first?.url_from === 'string' ? (first.url_from as string) : null,
      targetLinks,
      domainRank: countOf(first?.domain_from_rank as number | undefined),
      pageFromRank: countOf(first?.page_from_rank as number | undefined),
      spamScore: countOf(first?.backlink_spam_score as number | undefined),
      firstSeen: firstString(first?.first_seen as string | undefined),
      lastSeen: firstString(first?.last_seen as string | undefined),
      raw: item,
    });
  }
  return normalized;
}

export function normalizeTimeseries(
  result: Record<string, unknown>[],
): NormalizedTimeseriesPoint[] {
  const normalized: NormalizedTimeseriesPoint[] = [];
  for (const item of result) {
    const parsedItem = timeseriesItemSchema.safeParse(item);
    if (!parsedItem.success) continue;
    const data = parsedItem.data;
    if (typeof data.date !== 'string') continue;
    normalized.push({
      date: data.date,
      backlinks: countOf(data.backlinks),
      referringDomains: countOf(data.referring_domains),
      raw: item,
    });
  }
  return normalized;
}

export function normalizeNewLostTimeseries(
  result: Record<string, unknown>[],
): NormalizedNewLostPoint[] {
  const normalized: NormalizedNewLostPoint[] = [];
  for (const item of result) {
    const parsedItem = timeseriesItemSchema.safeParse(item);
    if (!parsedItem.success) continue;
    const data = parsedItem.data;
    if (typeof data.date !== 'string') continue;
    normalized.push({
      date: data.date,
      newBacklinks: countOf(data.new_backlinks),
      lostBacklinks: countOf(data.lost_backlinks),
      newReferringDomains:
        countOf(data.new_referring_domains) ?? countOf(data.new_reffering_domains),
      lostReferringDomains:
        countOf(data.lost_referring_domains) ?? countOf(data.lost_reffering_domains),
      raw: item,
    });
  }
  return normalized;
}

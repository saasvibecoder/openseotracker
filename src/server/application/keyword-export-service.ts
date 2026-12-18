/**
 * Keyword research CSV export (Phase 2).
 *
 * Small exports stream directly as a response; larger ones are written to R2
 * under a tenant-scoped key and downloaded through an authenticated endpoint.
 * No public R2 URLs are ever issued.
 */

import { assertCan } from '@/server/domain/authorization';
import { NotFoundError } from '@/server/domain/errors';
import type { Principal } from '@/server/domain/principal';
import { languageName } from '@/lib/geo';
import { buildStorageKey, type StorageAdapter } from '@/server/infrastructure/storage';
import type {
  KeywordResearchRepository,
  ResearchExportRepository,
} from '@/server/infrastructure/db/keyword-research-repository';
import type { KeywordResearch, KeywordResult, ResearchExport } from '@/db/schema';

const INLINE_EXPORT_MAX_ROWS = 1000;

const CSV_HEADERS = [
  'Keyword',
  'Location',
  'Language',
  'Search Volume',
  'CPC',
  'CPC Currency',
  'Competition',
  'Competition Level',
  'Search Intent',
  'Provider Updated At',
  'Retrieved At',
];

/**
 * CSV field escaping: quotes, commas, line breaks, Unicode-safe. Cells that
 * a spreadsheet could interpret as a formula are prefixed with a single quote
 * (formula-injection mitigation).
 */
export function csvEscape(value: string): string {
  let v = value;
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  if (/[",\n\r]/.test(v)) v = `"${v.replace(/"/g, '""')}"`;
  return v;
}

export function csvCell(value: string | number | null): string {
  return csvEscape(value === null ? '' : String(value));
}

export function isoDate(seconds: number | null): string {
  return seconds === null ? '' : new Date(seconds * 1000).toISOString();
}

export function buildKeywordCsv(research: KeywordResearch, results: KeywordResult[]): string {
  const lines = [CSV_HEADERS.map(csvCell).join(',')];
  for (const r of results) {
    lines.push(
      [
        csvCell(r.keyword),
        csvCell(research.locationName),
        csvCell(languageName(r.languageCode)),
        csvCell(r.searchVolume),
        csvCell(r.cpc),
        csvCell(r.cpcCurrency),
        csvCell(r.competition),
        csvCell(r.competitionLevel),
        csvCell(r.searchIntent),
        csvCell(isoDate(r.providerUpdatedAt)),
        csvCell(isoDate(r.retrievedAt)),
      ].join(','),
    );
  }
  return `${lines.join('\r\n')}\r\n`;
}

export function exportFileName(research: KeywordResearch): string {
  const date = new Date(research.createdAt * 1000).toISOString().slice(0, 10);
  const slug = research.seedKeyword
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  return `keyword-research-${research.researchType}-${slug || 'export'}-${date}.csv`;
}

export class KeywordExportService {
  constructor(
    private readonly researches: KeywordResearchRepository,
    private readonly exports: ResearchExportRepository,
    private readonly storage: StorageAdapter | null,
  ) {}

  /**
   * Creates an export for a research session. Returns the export metadata plus
   * the CSV content when it is delivered inline (no R2 round-trip needed).
   */
  async create(
    principal: Principal,
    orgId: string,
    researchId: string,
  ): Promise<{ export: ResearchExport; csv: string | null }> {
    assertCan(principal, orgId, 'project:read');
    const research = await this.researches.findByIdInOrg(orgId, researchId);
    if (!research) throw new NotFoundError('Research not found');
    if (research.researchType === 'serp') {
      throw new NotFoundError('SERP research sessions are viewed inline and cannot be exported');
    }
    const results = await this.researches.listResults(researchId);
    const csv = buildKeywordCsv(research, results);

    const record = await this.exports.create({
      orgId,
      projectId: research.projectId,
      userId: principal.userId,
      researchId,
      fileName: exportFileName(research),
    });

    if (results.length > INLINE_EXPORT_MAX_ROWS) {
      if (!this.storage) {
        await this.exports.complete(record.id, null, results.length, csv.length);
        return { export: { ...record, status: 'completed', rowCount: results.length }, csv };
      }
      const key = buildStorageKey(
        orgId,
        research.projectId ?? 'none',
        'exports',
        `${record.id}.csv`,
      );
      await this.storage.put(key, csv, 'text/csv; charset=utf-8');
      await this.exports.complete(record.id, key, results.length, csv.length);
      return {
        export: { ...record, status: 'completed', storageKey: key, rowCount: results.length },
        csv: null,
      };
    }

    await this.exports.complete(record.id, null, results.length, csv.length);
    return { export: { ...record, status: 'completed', rowCount: results.length }, csv };
  }

  async get(principal: Principal, orgId: string, exportId: string): Promise<ResearchExport> {
    assertCan(principal, orgId, 'project:read');
    const record = await this.exports.findByIdInOrg(orgId, exportId);
    if (!record) throw new NotFoundError('Export not found');
    return record;
  }

  /**
   * Authenticated download. Inline exports regenerate from persisted results;
   * R2-backed exports are read through the storage adapter under the caller's
   * tenant scope. Cross-organization IDs 404.
   */
  async download(
    principal: Principal,
    orgId: string,
    exportId: string,
  ): Promise<{ fileName: string; csv: string }> {
    assertCan(principal, orgId, 'project:read');
    const record = await this.exports.findByIdInOrg(orgId, exportId);
    if (!record) throw new NotFoundError('Export not found');
    if (record.researchId === null) throw new NotFoundError('Export has no research session');

    if (record.storageKey !== null) {
      if (!this.storage) throw new Error('Storage adapter unavailable');
      const obj = await this.storage.get(record.storageKey);
      if (!obj) throw new NotFoundError('Export file is no longer available');
      const body = typeof obj.body === 'string' ? obj.body : await streamToText(obj.body);
      return { fileName: record.fileName ?? 'keyword-research-export.csv', csv: body };
    }

    const research = await this.researches.findByIdInOrg(orgId, record.researchId);
    if (!research) throw new NotFoundError('Research not found');
    const results = await this.researches.listResults(record.researchId);
    return {
      fileName: record.fileName ?? exportFileName(research),
      csv: buildKeywordCsv(research, results),
    };
  }
}

function streamToText(body: ReadableStream | ArrayBuffer): Promise<string> {
  if (body instanceof ArrayBuffer) {
    return Promise.resolve(new TextDecoder().decode(new Uint8Array(body)));
  }
  return new Response(body).text();
}

import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { createD1Adapter, applyMigrations } from '../helpers/d1-adapter';
import { seedTenant } from '../helpers/seed';
import { createDb } from '@/db/client';
import { AuditService } from '@/server/application/audit-service';
import { AuditEventRepository } from '@/server/infrastructure/db/audit-repository';
import { ProjectRepository } from '@/server/infrastructure/db/tenant-repositories';
import { ProjectService } from '@/server/application/project-service';
import {
  KeywordResearchRepository,
  ProviderUsageRepository,
  ResearchExportRepository,
} from '@/server/infrastructure/db/keyword-research-repository';
import {
  KeywordResearchService,
  ProviderUsageService,
  ResearchHistoryService,
} from '@/server/application/keyword-research-service';
import { KeywordExportService } from '@/server/application/keyword-export-service';
import {
  handleCreateExport,
  handleDataForSeoTest,
  handleDownloadExport,
  handleKeywordSuggestions,
  handleProviderUsage,
  handleResearchHistory,
} from '@/server/api/keyword-research-handlers';
import type { ApiContext } from '@/server/api/handlers';
import { ForbiddenError } from '@/server/domain/errors';
import { mapDomainError } from '@/server/api/handlers';
import type { KeywordResearchProvider, NormalizedKeywordResult } from '@/server/providers/types';
import type { Principal } from '@/server/domain/principal';
import type { RuntimeEnv } from '@/lib/env';

/** Phase 2 API handler tests: request shape, auth, org scoping, safe errors. */

function fakeProvider(): KeywordResearchProvider {
  const results: NormalizedKeywordResult[] = [
    {
      keyword: 'seo tool',
      locationCode: 2840,
      languageCode: 'en',
      searchVolume: 900,
      cpc: '1.10',
      cpcCurrency: 'USD',
      competition: '0.4',
      competitionLevel: 'LOW',
      searchIntent: 'commercial',
      monthlySearches: null,
      keywordDifficulty: null,
      provider: 'fake',
      providerUpdatedAt: null,
      retrievedAt: 1700000000,
    },
  ];
  return {
    name: 'fake',
    takeLastUsage: () => ({
      endpoint: '/fake/endpoint',
      cost: 0.01,
      currency: 'USD',
      durationMs: 3,
    }),
    async getSuggestions() {
      return results;
    },
    async getMetrics() {
      return results;
    },
    async getSerp(input) {
      return {
        keyword: input.keyword,
        locationCode: input.locationCode,
        languageCode: input.languageCode,
        device: input.device,
        retrievedAt: 1700000000,
        totalResults: 0,
        providerUpdatedAt: null,
        items: [],
      };
    },
    async validateConnection() {
      return { ok: true, provider: 'fake', errorCode: null, message: 'ok', durationMs: 1 };
    },
  };
}

function principal(
  userId: string,
  orgId: string,
  role: 'owner' | 'admin' | 'member' | 'viewer',
): Principal {
  return {
    userId,
    email: `${userId}@t.local`,
    name: 'U',
    sessionId: 's',
    membership: { orgId, role },
  };
}

async function buildContexts() {
  const db = new DatabaseSync(':memory:');
  await applyMigrations(db);
  const drizzle = createDb(createD1Adapter(db));

  const { userId, orgId, projectId } = seedTenant(db, {
    orgId: 'org-a',
    orgSlug: 'org-a',
    role: 'owner',
    withProject: { projectId: 'proj-a' },
  });
  const other = seedTenant(db, { orgId: 'org-b', orgSlug: 'org-b', role: 'owner' });

  const audit = new AuditService(new AuditEventRepository(drizzle));
  const projects = new ProjectService(new ProjectRepository(drizzle), audit);
  const researches = new KeywordResearchRepository(drizzle);
  const usageRepo = new ProviderUsageRepository(drizzle);
  const exportRepo = new ResearchExportRepository(drizzle);
  const provider = fakeProvider();

  const services = {
    keywordResearch: new KeywordResearchService(provider, researches, usageRepo, projects),
    researchHistory: new ResearchHistoryService(researches, projects),
    keywordExport: new KeywordExportService(researches, exportRepo, null),
    providerUsage: new ProviderUsageService(usageRepo),
    providerTest: provider,
  } as never as ApiContext['services'];

  const ctx: ApiContext = {
    env: { APP_ENV: 'development' } as never as RuntimeEnv,
    services,
    principal: null,
    ip: '127.0.0.1',
  };
  return { ctx, userId, orgId, otherUserId: other.userId, otherOrgId: other.orgId, projectId };
}

let state: Awaited<ReturnType<typeof buildContexts>>;
beforeEach(async () => {
  state = await buildContexts();
});

function post(url: string, body: unknown, p: Principal): Request {
  state.ctx.principal = p;
  return new Request(`https://app.test${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function get(url: string, p: Principal): Request {
  state.ctx.principal = p;
  return new Request(`https://app.test${url}`);
}

describe('keyword research API handlers', () => {
  it('runs suggestions through the handler envelope', async () => {
    const owner = principal(state.userId, state.orgId, 'owner');
    const res = await handleKeywordSuggestions(
      post(
        '/api/keyword-research/suggestions',
        {
          orgId: state.orgId,
          keyword: 'seo',
          locationCode: 2840,
          languageCode: 'en',
          limit: 10,
          offset: 0,
          includeSeedKeyword: true,
          includeSerpInfo: false,
        },
        owner,
      ),
      state.ctx,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { research: { status: string }; results: unknown[] };
    };
    expect(body.data.research.status).toBe('completed');
    expect(body.data.results).toHaveLength(1);
  });

  it('rejects unauthenticated and invalid bodies', async () => {
    state.ctx.principal = null;
    const res = await handleKeywordSuggestions(
      new Request('https://app.test/api/keyword-research/suggestions', {
        method: 'POST',
        body: '{}',
      }),
      state.ctx,
    ).catch((error: unknown) => mapDomainError(error));
    expect(res.status).toBe(401);

    const owner = principal(state.userId, state.orgId, 'owner');
    const bad = await handleKeywordSuggestions(
      post('/api/keyword-research/suggestions', { orgId: state.orgId, keyword: 'x' }, owner),
      state.ctx,
    ).catch((error: unknown) => mapDomainError(error));
    expect(bad.status).toBe(422);
  });

  it('lists history scoped to the organization', async () => {
    const owner = principal(state.userId, state.orgId, 'owner');
    await handleKeywordSuggestions(
      post(
        '/api/keyword-research/suggestions',
        {
          orgId: state.orgId,
          keyword: 'seo',
          locationCode: 2840,
          languageCode: 'en',
          limit: 10,
          offset: 0,
          includeSeedKeyword: true,
          includeSerpInfo: false,
        },
        owner,
      ),
      state.ctx,
    );
    const list = await handleResearchHistory(
      get(`/api/keyword-research/history?orgId=${state.orgId}`, owner),
      state.ctx,
    );
    const body = (await list.json()) as { data: { total: number; items: { orgId: string }[] } };
    expect(body.data.total).toBe(1);
    expect(body.data.items[0]?.orgId).toBe(state.orgId);

    const outsider = principal(state.otherUserId, state.otherOrgId, 'owner');
    const otherList = await handleResearchHistory(
      get(`/api/keyword-research/history?orgId=${state.otherOrgId}`, outsider),
      state.ctx,
    );
    const otherBody = (await otherList.json()) as { data: { total: number } };
    expect(otherBody.data.total).toBe(0);
  });

  it('creates and downloads an export via the API', async () => {
    const owner = principal(state.userId, state.orgId, 'owner');
    const runRes = await handleKeywordSuggestions(
      post(
        '/api/keyword-research/suggestions',
        {
          orgId: state.orgId,
          keyword: 'seo',
          locationCode: 2840,
          languageCode: 'en',
          limit: 10,
          offset: 0,
          includeSeedKeyword: true,
          includeSerpInfo: false,
        },
        owner,
      ),
      state.ctx,
    );
    const run = (await runRes.json()) as { data: { research: { id: string } } };
    const researchId = run.data.research.id;

    const exportRes = await handleCreateExport(
      post('/api/keyword-research/exports', { orgId: state.orgId, researchId }, owner),
      state.ctx,
    );
    expect(exportRes.status).toBe(201);
    const exportBody = (await exportRes.json()) as { data: { export: { id: string } } };
    const exportId = exportBody.data.export.id;

    const download = await handleDownloadExport(
      get(`/api/keyword-research/exports/${exportId}/download?orgId=${state.orgId}`, owner),
      state.ctx,
    );
    expect(download.status).toBe(200);
    expect(download.headers.get('Content-Type')).toContain('text/csv');
    expect(download.headers.get('Content-Disposition')).toContain('attachment');
    const csv = await download.text();
    expect(csv).toContain('seo tool');
  });

  it('maps a not-configured provider to a safe domain error response', async () => {
    const audit = new AuditService(
      new AuditEventRepository(createDb(createD1Adapter(new DatabaseSync(':memory:')))),
    );
    void audit;
    const owner = principal(state.userId, state.orgId, 'owner');
    const services = {
      ...state.ctx.services,
      providerTest: null,
    } as never as ApiContext['services'];
    const res = await handleDataForSeoTest(
      post('/api/admin/providers/dataforseo/test', { orgId: state.orgId }, { ...owner }),
      { ...state.ctx, services },
    );
    const body = (await res.json()) as { data: { ok: boolean; message: string } };
    expect(body.data.ok).toBe(false);
    expect(body.data.message).toContain('not configured');
  });

  it('restricts the provider test endpoint to admins', async () => {
    const viewer = principal(state.userId, state.orgId, 'viewer');
    await expect(
      handleDataForSeoTest(
        post('/api/admin/providers/dataforseo/test', { orgId: state.orgId }, viewer),
        state.ctx,
      ),
    ).rejects.toSatisfy(
      (e: unknown) =>
        e instanceof ForbiddenError || (e instanceof Error && e.name === 'HandledResponse'),
    );
  });

  it('scopes usage to the organization', async () => {
    const owner = principal(state.userId, state.orgId, 'owner');
    await handleKeywordSuggestions(
      post(
        '/api/keyword-research/suggestions',
        {
          orgId: state.orgId,
          keyword: 'seo',
          locationCode: 2840,
          languageCode: 'en',
          limit: 10,
          offset: 0,
          includeSeedKeyword: true,
          includeSerpInfo: false,
        },
        owner,
      ),
      state.ctx,
    );
    const res = await handleProviderUsage(
      get(`/api/keyword-research/usage?orgId=${state.orgId}`, owner),
      state.ctx,
    );
    const body = (await res.json()) as {
      data: { totalRequests: number; totalCost: number | null };
    };
    expect(body.data.totalRequests).toBe(1);
    expect(body.data.totalCost).toBeCloseTo(0.01);

    const outsider = principal(state.otherUserId, state.otherOrgId, 'owner');
    const otherRes = await handleProviderUsage(
      get(`/api/keyword-research/usage?orgId=${state.otherOrgId}`, outsider),
      state.ctx,
    );
    const otherBody = (await otherRes.json()) as { data: { totalRequests: number } };
    expect(otherBody.data.totalRequests).toBe(0);
  });

  it('maps domain errors via mapDomainError', () => {
    const res = mapDomainError(new ForbiddenError('nope'));
    expect(res.status).toBe(403);
  });
});

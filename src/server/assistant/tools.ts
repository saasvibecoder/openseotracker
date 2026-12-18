import type { Principal } from '@/server/domain/principal';
import { NotFoundError, ValidationError } from '@/server/domain/errors';
import type { ProjectService } from '@/server/application/project-service';

/**
 * Assistant + MCP tool registry (Phase 7, Doc/AI-INTEGRATION.md §4–5).
 *
 * Tools are thin, org-scoped wrappers over EXISTING application services —
 * they never query the database directly and never invent metrics. Every
 * tool receives the acting principal; authorization is enforced by the
 * underlying services (`assertCan` inside each service call).
 */

export interface AssistantToolSpec {
  name: string;
  description: string;
  parameters: Record<
    string,
    { type: 'string' | 'number'; description: string; required?: boolean }
  >;
}

export interface AssistantToolDeps {
  projects: ProjectService;
  rankConfigs: { list(principal: Principal, orgId: string, projectId?: string): Promise<unknown> };
  rankAnalytics: {
    overview(principal: Principal, orgId: string, configId: string): Promise<unknown>;
  };
  backlinkConfigs: {
    list(principal: Principal, orgId: string, projectId: string): Promise<unknown>;
  };
  backlinkAnalysis: {
    overview(principal: Principal, orgId: string, configId: string): Promise<unknown>;
  };
  siteAuditConfigs: {
    list(principal: Principal, orgId: string, projectId?: string): Promise<unknown>;
  };
  siteAuditQueries: {
    overview(
      principal: Principal,
      orgId: string,
      projectId: string,
      auditId: string,
    ): Promise<unknown>;
  };
  aiVisibilityConfigs: { list(principal: Principal, orgId: string): Promise<unknown> };
  aiVisibilityAnalytics: {
    overview(principal: Principal, orgId: string, configId: string): Promise<unknown>;
    history(principal: Principal, orgId: string, configId: string): Promise<unknown>;
  };
  keywordResearch: {
    list(
      principal: Principal,
      orgId: string,
      filters: {
        researchType?: 'suggestions' | 'metrics' | 'serp' | undefined;
        projectId?: string | undefined;
        page: number;
        pageSize: number;
      },
    ): Promise<unknown>;
  };
}

export const ASSISTANT_TOOLS: AssistantToolSpec[] = [
  {
    name: 'get_project_overview',
    description:
      'List the SEO modules configured for the organization (rank tracking, backlinks, site audits, AI visibility), with names and IDs.',
    parameters: {},
  },
  {
    name: 'get_keyword_research',
    description: 'List recent keyword research runs (Phase 2 data) with type and status.',
    parameters: {
      projectId: { type: 'string', description: 'Optional project filter' },
      researchType: {
        type: 'string',
        description: 'Optional: suggestions | metrics | serp',
      },
    },
  },
  {
    name: 'get_rank_tracking',
    description:
      'Rank-tracking overview for one configuration: positions, distribution, gains/losses.',
    parameters: {
      configId: { type: 'string', description: 'Rank tracking configuration ID', required: true },
    },
  },
  {
    name: 'get_backlink_analysis',
    description:
      'Backlink-analysis overview for one configuration: profile summary, top referring domains.',
    parameters: {
      configId: { type: 'string', description: 'Backlink configuration ID', required: true },
    },
  },
  {
    name: 'get_site_audit',
    description: 'Site-audit overview for one audit run: crawled pages, issues by severity.',
    parameters: {
      auditId: { type: 'string', description: 'Site-audit run ID', required: true },
      projectId: { type: 'string', description: 'Project ID the audit belongs to', required: true },
    },
  },
  {
    name: 'get_ai_visibility',
    description:
      'AI-visibility overview for one configuration: mentions, sentiment, share of voice, citations.',
    parameters: {
      configId: { type: 'string', description: 'AI visibility configuration ID', required: true },
    },
  },
  {
    name: 'get_visibility_history',
    description: 'AI-visibility history for one configuration across completed runs.',
    parameters: {
      configId: { type: 'string', description: 'AI visibility configuration ID', required: true },
    },
  },
  {
    name: 'generate_seo_report',
    description:
      'Aggregate a structured SEO report for the organization: module inventories plus the latest overviews of every configured module.',
    parameters: {},
  },
];

export const MCP_TOOL_NAMES: readonly string[] = ASSISTANT_TOOLS.map((tool) => tool.name);

function stringArg(args: Record<string, unknown>, key: string): string | undefined {
  const value = args[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export async function executeAssistantTool(
  deps: AssistantToolDeps,
  principal: Principal,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  switch (name) {
    case 'get_project_overview': {
      const [rank, backlinks, audits, visibility] = await Promise.all([
        deps.rankConfigs.list(principal, principal.membership!.orgId),
        deps.backlinkConfigs.list(
          principal,
          principal.membership!.orgId,
          stringArg(args, 'projectId') ?? '',
        ),
        deps.siteAuditConfigs.list(principal, principal.membership!.orgId),
        deps.aiVisibilityConfigs.list(principal, principal.membership!.orgId),
      ]);
      return { rankTracking: rank, backlinks, siteAudits: audits, aiVisibility: visibility };
    }
    case 'get_keyword_research': {
      const researchType = stringArg(args, 'researchType');
      return deps.keywordResearch.list(principal, principal.membership!.orgId, {
        researchType:
          researchType === 'suggestions' || researchType === 'metrics' || researchType === 'serp'
            ? researchType
            : undefined,
        projectId: stringArg(args, 'projectId'),
        page: 1,
        pageSize: 10,
      });
    }
    case 'get_rank_tracking': {
      const configId = stringArg(args, 'configId');
      if (!configId) throw new ValidationError('configId is required');
      return deps.rankAnalytics.overview(principal, principal.membership!.orgId, configId);
    }
    case 'get_backlink_analysis': {
      const configId = stringArg(args, 'configId');
      if (!configId) throw new ValidationError('configId is required');
      return deps.backlinkAnalysis.overview(principal, principal.membership!.orgId, configId);
    }
    case 'get_site_audit': {
      const auditId = stringArg(args, 'auditId');
      const projectId = stringArg(args, 'projectId');
      if (!auditId || !projectId) throw new ValidationError('auditId and projectId are required');
      return deps.siteAuditQueries.overview(
        principal,
        principal.membership!.orgId,
        projectId,
        auditId,
      );
    }
    case 'get_ai_visibility': {
      const configId = stringArg(args, 'configId');
      if (!configId) throw new ValidationError('configId is required');
      return deps.aiVisibilityAnalytics.overview(principal, principal.membership!.orgId, configId);
    }
    case 'get_visibility_history': {
      const configId = stringArg(args, 'configId');
      if (!configId) throw new ValidationError('configId is required');
      return deps.aiVisibilityAnalytics.history(principal, principal.membership!.orgId, configId);
    }
    case 'generate_seo_report': {
      const [rank, backlinks, audits, visibility, research] = await Promise.all([
        deps.rankConfigs.list(principal, principal.membership!.orgId),
        deps.backlinkConfigs.list(principal, principal.membership!.orgId, ''),
        deps.siteAuditConfigs.list(principal, principal.membership!.orgId),
        deps.aiVisibilityConfigs.list(principal, principal.membership!.orgId),
        deps.keywordResearch.list(principal, principal.membership!.orgId, {
          page: 1,
          pageSize: 5,
        }),
      ]);
      return {
        generatedAt: Math.floor(Date.now() / 1000),
        modules: { rankTracking: rank, backlinks, siteAudits: audits, aiVisibility: visibility },
        recentResearch: research,
        note:
          'Structured summary from persisted OpenSeoTracker data. Ask for a specific module ' +
          'overview with a configuration ID for detail.',
      };
    }
    default:
      throw new NotFoundError(`Unknown tool: ${name}`);
  }
}

export function toolSpecsForPrompt(): string {
  return JSON.stringify(
    ASSISTANT_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: Object.fromEntries(
        Object.entries(tool.parameters).map(([key, spec]) => [key, spec.type]),
      ),
    })),
  );
}

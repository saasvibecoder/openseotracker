import type { ApiContext } from './handlers';
import {
  handleCreateExampleJob,
  handleCreateOrganization,
  handleCreateProject,
  handleDeleteOrganization,
  handleDeleteProject,
  handleGetOrganization,
  handleGetProject,
  handleListAuditEvents,
  handleListOrganizations,
  handleListProjects,
  handleLogin,
  handleLogout,
  handleMe,
  handleRecordAuditEvent,
  handleRegister,
  handleTransferOwnership,
  handleUpdateOrganization,
  handleUpdateProject,
  mapDomainError,
} from './handlers';
import {
  handleCreateExport,
  handleDataForSeoTest,
  handleDownloadExport,
  handleGetExport,
  handleKeywordMetrics,
  handleKeywordSuggestions,
  handleProviderUsage,
  handleResearchHistory,
  handleResearchHistoryItem,
  handleSerpResearch,
} from './keyword-research-handlers';
import {
  handleAcknowledgeRankAlert,
  handleAddRankCompetitor,
  handleAddRankKeywords,
  handleCreateRankAlertRule,
  handleCreateRankConfig,
  handleCreateRankExport,
  handleDeleteRankCompetitor,
  handleDeleteRankConfig,
  handleDeleteRankKeyword,
  handleDownloadRankExport,
  handleGetRankConfig,
  handleGetRankExport,
  handleImportRankKeywords,
  handleListRankAlerts,
  handleListRankCompetitors,
  handleListRankConfigs,
  handleListRankKeywords,
  handleRankConfigHistory,
  handleRankConfigOverview,
  handleRankKeywordHistory,
  handleRunRankCheck,
  handleUpdateRankAlertRule,
  handleUpdateRankConfig,
  handleUpdateRankKeyword,
} from './rank-tracking-handlers';
import {
  handleAddCompetitor,
  handleCreateCompetitorConfig,
  handleCreateCompetitorExport,
  handleDeleteCompetitor,
  handleDeleteCompetitorConfig,
  handleDownloadCompetitorExport,
  handleGetCompetitorConfig,
  handleGetCompetitorExport,
  handleGetCompetitorOverview,
  handleGetCompetitorGaps,
  handleGetCompetitorRun,
  handleListCompetitorConfigs,
  handleListCompetitorDiscoveries,
  handleListCompetitorOpportunities,
  handleListCompetitorRuns,
  handleListCompetitors,
  handleListDiscoveryResults,
  handleReviewDiscoveryResult,
  handleSetCompetitorConfigStatus,
  handleStartCompetitorDiscovery,
  handleStartDomainComparison,
  handleStartHistorical,
  handleStartKeywordCollection,
  handleStartKeywordGap,
  handleUpdateCompetitor,
  handleUpdateCompetitorConfig,
  handleUpdateCompetitorOpportunity,
} from './competitor-analysis-handlers';
import {
  handleCancelSiteAudit,
  handleCreateSiteAuditConfig,
  handleCreateSiteAuditExport,
  handleDeleteSiteAuditConfig,
  handleDownloadSiteAuditExport,
  handleGetSiteAuditConfig,
  handleListSiteAuditConfigs,
  handleListSiteAuditRuns,
  handleSiteAuditHistory,
  handleSiteAuditIssues,
  handleSiteAuditLinks,
  handleSiteAuditOverview,
  handleSiteAuditPages,
  handleSiteAuditSitemaps,
  handleSiteAuditStatus,
  handleStartSiteAudit,
  handleUpdateSiteAuditConfig,
  handleUpdateSiteAuditIssue,
} from './site-audit-handlers';
import {
  handleAcknowledgeBacklinkAlert,
  handleAddBacklinkCompetitor,
  handleBacklinkAnchors,
  handleBacklinkGaps,
  handleBacklinkHistory,
  handleBacklinkLinks,
  handleBacklinkOverview,
  handleBacklinkReferringDomains,
  handleBacklinkRuns,
  handleCompareBacklinkCompetitors,
  handleCreateBacklinkAlertRule,
  handleCreateBacklinkConfig,
  handleCreateBacklinkExport,
  handleDeleteBacklinkCompetitor,
  handleDeleteBacklinkConfig,
  handleDeleteBacklinkOpportunity,
  handleGetBacklinkConfig,
  handleGetBacklinkExport,
  handleListBacklinkAlertRules,
  handleListBacklinkCompetitors,
  handleListBacklinkConfigs,
  handleListBacklinkOpportunities,
  handleStartBacklinkAnalysis,
  handleUpdateBacklinkAlertRule,
  handleUpdateBacklinkCompetitor,
  handleUpdateBacklinkConfig,
  handleUpdateBacklinkOpportunity,
} from './backlink-handlers';
import { jsonError } from './responses';
import {
  handleAddAiCompetitor,
  handleAddAiPrompts,
  handleArchiveAssistantConversation,
  handleCreateAiProvider,
  handleCreateAiVisibilityConfig,
  handleCreateAssistantConversation,
  handleCreateMcpKey,
  handleDeleteAiCompetitor,
  handleDeleteAiPrompt,
  handleDeleteAiProvider,
  handleDeleteAiVisibilityConfig,
  handleGetAiVisibilityConfig,
  handleGetAiVisibilityRun,
  handleGetAssistantConversation,
  handleAiVisibilityHistory,
  handleAiVisibilityOverview,
  handleListAiCompetitors,
  handleListAiPrompts,
  handleListAiProviders,
  handleListAiVisibilityConfigs,
  handleListAiVisibilityRuns,
  handleListAssistantConversations,
  handleListMcpKeys,
  handlePostAssistantMessage,
  handleRevokeMcpKey,
  handleStartAiVisibilityRun,
  handleTestAiProvider,
  handleUpdateAiPrompt,
  handleUpdateAiProvider,
  handleUpdateAiVisibilityConfig,
} from './ai-handlers';
import { handleMcpEndpoint } from './mcp-endpoint';
import {
  handleCreateCheckout,
  handleCreatePortalSession,
  handleGetSubscription,
  handleJobMetrics,
  handleListInvoices,
  handleListPlans,
  handlePaymentWebhook,
  handleUsageOverview,
} from './billing-handlers';
import type { Logger } from '@/server/logging';

/**
 * API router. Exact-match routes first, then parameterized /organizations
 * routes. Every handler error is mapped through `mapDomainError`; unexpected
 * errors become a 500 without leaking internals.
 */

type Handler = (request: Request, ctx: ApiContext) => Promise<Response>;
type ParamHandler = (request: Request, ctx: ApiContext, ...params: string[]) => Promise<Response>;

interface ExactRoute {
  method: string;
  path: string;
  handler: Handler;
  auth: 'required' | 'optional' | 'none';
}

interface ParamRoute {
  method: string;
  pattern: RegExp;
  handler: ParamHandler;
  auth: 'required' | 'optional' | 'none';
}

const AI_EXACT_ROUTES: ExactRoute[] = [
  {
    method: 'POST',
    path: '/api/ai/providers',
    handler: handleCreateAiProvider,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/ai-visibility/configs',
    handler: handleCreateAiVisibilityConfig,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/assistant/conversations',
    handler: handleCreateAssistantConversation,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/mcp/keys',
    handler: handleCreateMcpKey,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/mcp',
    handler: handleMcpEndpoint,
    auth: 'none',
  },
];

const EXACT_ROUTES: ExactRoute[] = [
  { method: 'POST', path: '/api/auth/register', handler: handleRegister, auth: 'none' },
  { method: 'POST', path: '/api/auth/login', handler: handleLogin, auth: 'none' },
  { method: 'POST', path: '/api/auth/logout', handler: handleLogout, auth: 'optional' },
  { method: 'GET', path: '/api/me', handler: handleMe, auth: 'required' },
  { method: 'POST', path: '/api/audit-events', handler: handleRecordAuditEvent, auth: 'required' },
  { method: 'GET', path: '/api/audit-events', handler: handleListAuditEvents, auth: 'required' },
  { method: 'POST', path: '/api/jobs/example', handler: handleCreateExampleJob, auth: 'required' },
  {
    method: 'POST',
    path: '/api/site-audits/configs',
    handler: handleCreateSiteAuditConfig,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/site-audits/configs',
    handler: handleListSiteAuditConfigs,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/backlinks/configs',
    handler: handleCreateBacklinkConfig,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/backlinks/configs',
    handler: handleListBacklinkConfigs,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/backlinks/alerts',
    handler: handleCreateBacklinkAlertRule,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/backlinks/exports',
    handler: handleCreateBacklinkExport,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/keyword-research/suggestions',
    handler: handleKeywordSuggestions,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/keyword-research/metrics',
    handler: handleKeywordMetrics,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/keyword-research/serp',
    handler: handleSerpResearch,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/keyword-research/history',
    handler: handleResearchHistory,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/keyword-research/usage',
    handler: handleProviderUsage,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/keyword-research/exports',
    handler: handleCreateExport,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/admin/providers/dataforseo/test',
    handler: handleDataForSeoTest,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/organizations',
    handler: handleCreateOrganization,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/organizations',
    handler: handleListOrganizations,
    auth: 'required',
  },
  // --- Rank tracking (Phase 3) ---
  {
    method: 'POST',
    path: '/api/rank-tracking/configs',
    handler: handleCreateRankConfig,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/rank-tracking/configs',
    handler: handleListRankConfigs,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/rank-tracking/alerts',
    handler: handleCreateRankAlertRule,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/rank-tracking/exports',
    handler: handleCreateRankExport,
    auth: 'required',
  },
  ...AI_EXACT_ROUTES,
  {
    method: 'GET',
    path: '/api/billing/plans',
    handler: handleListPlans,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/billing/subscription',
    handler: handleGetSubscription,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/billing/checkout',
    handler: handleCreateCheckout,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/billing/portal',
    handler: handleCreatePortalSession,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/billing/invoices',
    handler: handleListInvoices,
    auth: 'required',
  },
  {
    method: 'POST',
    path: '/api/billing/webhooks/stripe',
    handler: handlePaymentWebhook,
    auth: 'none',
  },
  {
    method: 'GET',
    path: '/api/usage',
    handler: handleUsageOverview,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/admin/jobs/metrics',
    handler: handleJobMetrics,
    auth: 'required',
  },
  // --- Competitor analysis (Phase 4) ---
  {
    method: 'POST',
    path: '/api/competitor-analysis/configs',
    handler: handleCreateCompetitorConfig,
    auth: 'required',
  },
  {
    method: 'GET',
    path: '/api/competitor-analysis/configs',
    handler: handleListCompetitorConfigs,
    auth: 'required',
  },
];

const RANK_PARAM_ROUTES: ParamRoute[] = [
  {
    method: 'GET',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)$/,
    handler: handleGetRankConfig,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)$/,
    handler: handleUpdateRankConfig,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)$/,
    handler: handleDeleteRankConfig,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)\/keywords$/,
    handler: handleListRankKeywords,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)\/keywords$/,
    handler: handleAddRankKeywords,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)\/keywords\/import$/,
    handler: handleImportRankKeywords,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)\/check$/,
    handler: handleRunRankCheck,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)\/overview$/,
    handler: handleRankConfigOverview,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)\/history$/,
    handler: handleRankConfigHistory,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)\/competitors$/,
    handler: handleListRankCompetitors,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)\/competitors$/,
    handler: handleAddRankCompetitor,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/rank-tracking\/configs\/([^/]+)\/alerts$/,
    handler: handleListRankAlerts,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/rank-tracking\/keywords\/([^/]+)\/history$/,
    handler: handleRankKeywordHistory,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/rank-tracking\/keywords\/([^/]+)$/,
    handler: handleUpdateRankKeyword,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/rank-tracking\/keywords\/([^/]+)$/,
    handler: handleDeleteRankKeyword,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/rank-tracking\/competitors\/([^/]+)$/,
    handler: handleDeleteRankCompetitor,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/rank-tracking\/alerts\/([^/]+)$/,
    handler: handleUpdateRankAlertRule,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/rank-tracking\/alerts\/([^/]+)\/acknowledge$/,
    handler: handleAcknowledgeRankAlert,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/rank-tracking\/exports\/([^/]+)\/download$/,
    handler: handleDownloadRankExport,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/rank-tracking\/exports\/([^/]+)$/,
    handler: handleGetRankExport,
    auth: 'required',
  },
];

const SITE_AUDIT_PARAM_ROUTES: ParamRoute[] = [
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/configs\/([^/]+)$/,
    handler: handleGetSiteAuditConfig,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/site-audits\/configs\/([^/]+)$/,
    handler: handleUpdateSiteAuditConfig,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/site-audits\/configs\/([^/]+)$/,
    handler: handleDeleteSiteAuditConfig,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/configs\/([^/]+)\/runs$/,
    handler: handleListSiteAuditRuns,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/site-audits\/([^/]+)\/run$/,
    handler: handleStartSiteAudit,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/site-audits\/([^/]+)\/cancel$/,
    handler: handleCancelSiteAudit,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/([^/]+)\/status$/,
    handler: handleSiteAuditStatus,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/([^/]+)\/pages$/,
    handler: handleSiteAuditPages,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/([^/]+)\/issues$/,
    handler: handleSiteAuditIssues,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/([^/]+)\/links$/,
    handler: handleSiteAuditLinks,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/([^/]+)\/sitemaps$/,
    handler: handleSiteAuditSitemaps,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/([^/]+)\/overview$/,
    handler: handleSiteAuditOverview,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/([^/]+)\/history$/,
    handler: handleSiteAuditHistory,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/site-audits\/issues\/([^/]+)$/,
    handler: handleUpdateSiteAuditIssue,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/site-audits\/([^/]+)\/export$/,
    handler: handleCreateSiteAuditExport,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/site-audits\/exports\/([^/]+)$/,
    handler: handleDownloadSiteAuditExport,
    auth: 'required',
  },
];

const BACKLINK_PARAM_ROUTES: ParamRoute[] = [
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)$/,
    handler: handleGetBacklinkConfig,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)$/,
    handler: handleUpdateBacklinkConfig,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)$/,
    handler: handleDeleteBacklinkConfig,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/analyze$/,
    handler: handleStartBacklinkAnalysis,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/overview$/,
    handler: handleBacklinkOverview,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/history$/,
    handler: handleBacklinkHistory,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/runs$/,
    handler: handleBacklinkRuns,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/links$/,
    handler: handleBacklinkLinks,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/referring-domains$/,
    handler: handleBacklinkReferringDomains,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/anchors$/,
    handler: handleBacklinkAnchors,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/competitors$/,
    handler: handleListBacklinkCompetitors,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/competitors$/,
    handler: handleAddBacklinkCompetitor,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/competitors\/compare$/,
    handler: handleCompareBacklinkCompetitors,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/gaps$/,
    handler: handleBacklinkGaps,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/opportunities$/,
    handler: handleListBacklinkOpportunities,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/configs\/([^/]+)\/alerts$/,
    handler: handleListBacklinkAlertRules,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/backlinks\/competitors\/([^/]+)$/,
    handler: handleUpdateBacklinkCompetitor,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/backlinks\/competitors\/([^/]+)$/,
    handler: handleDeleteBacklinkCompetitor,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/backlinks\/opportunities\/([^/]+)$/,
    handler: handleUpdateBacklinkOpportunity,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/backlinks\/opportunities\/([^/]+)$/,
    handler: handleDeleteBacklinkOpportunity,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/backlinks\/alerts\/([^/]+)$/,
    handler: handleUpdateBacklinkAlertRule,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/backlinks\/alerts\/([^/]+)\/acknowledge$/,
    handler: handleAcknowledgeBacklinkAlert,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/backlinks\/exports\/([^/]+)$/,
    handler: handleGetBacklinkExport,
    auth: 'required',
  },
];

const AI_PARAM_ROUTES: ParamRoute[] = [
  {
    method: 'GET',
    pattern: /^\/api\/ai\/providers$/,
    handler: handleListAiProviders,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/ai\/providers\/([^/]+)$/,
    handler: handleUpdateAiProvider,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/ai\/providers\/([^/]+)$/,
    handler: handleDeleteAiProvider,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/ai\/providers\/([^/]+)\/test$/,
    handler: handleTestAiProvider,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-visibility\/configs$/,
    handler: handleListAiVisibilityConfigs,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)$/,
    handler: handleGetAiVisibilityConfig,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)$/,
    handler: handleUpdateAiVisibilityConfig,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)$/,
    handler: handleDeleteAiVisibilityConfig,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)\/prompts$/,
    handler: handleAddAiPrompts,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)\/prompts$/,
    handler: handleListAiPrompts,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)\/competitors$/,
    handler: handleAddAiCompetitor,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)\/competitors$/,
    handler: handleListAiCompetitors,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)\/run$/,
    handler: handleStartAiVisibilityRun,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)\/runs$/,
    handler: handleListAiVisibilityRuns,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)\/overview$/,
    handler: handleAiVisibilityOverview,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-visibility\/configs\/([^/]+)\/history$/,
    handler: handleAiVisibilityHistory,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/ai-visibility\/prompts\/([^/]+)$/,
    handler: handleUpdateAiPrompt,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/ai-visibility\/prompts\/([^/]+)$/,
    handler: handleDeleteAiPrompt,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/ai-visibility\/competitors\/([^/]+)$/,
    handler: handleDeleteAiCompetitor,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/ai-visibility\/runs\/([^/]+)$/,
    handler: handleGetAiVisibilityRun,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/assistant\/conversations$/,
    handler: handleListAssistantConversations,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/assistant\/conversations\/([^/]+)$/,
    handler: handleGetAssistantConversation,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/assistant\/conversations\/([^/]+)\/messages$/,
    handler: handlePostAssistantMessage,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/assistant\/conversations\/([^/]+)$/,
    handler: handleArchiveAssistantConversation,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/mcp\/keys$/,
    handler: handleListMcpKeys,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/mcp\/keys\/([^/]+)$/,
    handler: handleRevokeMcpKey,
    auth: 'required',
  },
];

const COMPETITOR_PARAM_ROUTES: ParamRoute[] = [
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)$/,
    handler: handleGetCompetitorConfig,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)$/,
    handler: handleUpdateCompetitorConfig,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)$/,
    handler: handleDeleteCompetitorConfig,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/status$/,
    handler: handleSetCompetitorConfigStatus,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/discover$/,
    handler: handleStartCompetitorDiscovery,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/discoveries$/,
    handler: handleListCompetitorDiscoveries,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/competitors$/,
    handler: handleListCompetitors,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/competitors$/,
    handler: handleAddCompetitor,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/domain-comparison$/,
    handler: handleStartDomainComparison,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/keyword-collection$/,
    handler: handleStartKeywordCollection,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/keyword-gap$/,
    handler: handleStartKeywordGap,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/historical$/,
    handler: handleStartHistorical,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/opportunities$/,
    handler: handleListCompetitorOpportunities,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/overview$/,
    handler: handleGetCompetitorOverview,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/gaps$/,
    handler: handleGetCompetitorGaps,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/runs$/,
    handler: handleListCompetitorRuns,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/exports$/,
    handler: handleCreateCompetitorExport,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/discoveries\/([^/]+)$/,
    handler: handleListDiscoveryResults,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/competitor-analysis\/configs\/([^/]+)\/discovery-results\/([^/]+)\/review$/,
    handler: handleReviewDiscoveryResult,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/competitor-analysis\/competitors\/([^/]+)$/,
    handler: handleUpdateCompetitor,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/competitor-analysis\/competitors\/([^/]+)$/,
    handler: handleDeleteCompetitor,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/runs\/([^/]+)$/,
    handler: handleGetCompetitorRun,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/competitor-analysis\/opportunities\/([^/]+)$/,
    handler: handleUpdateCompetitorOpportunity,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/exports\/([^/]+)\/download$/,
    handler: handleDownloadCompetitorExport,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/competitor-analysis\/exports\/([^/]+)$/,
    handler: handleGetCompetitorExport,
    auth: 'required',
  },
];

const PARAM_ROUTES: ParamRoute[] = [
  ...COMPETITOR_PARAM_ROUTES,
  ...AI_PARAM_ROUTES,
  ...RANK_PARAM_ROUTES,
  ...SITE_AUDIT_PARAM_ROUTES,
  ...BACKLINK_PARAM_ROUTES,
  {
    method: 'GET',
    pattern: /^\/api\/keyword-research\/exports\/([^/]+)\/download$/,
    handler: handleDownloadExport,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/keyword-research\/exports\/([^/]+)$/,
    handler: handleGetExport,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/keyword-research\/history\/([^/]+)$/,
    handler: handleResearchHistoryItem,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/organizations\/([^/]+)\/projects\/([^/]+)$/,
    handler: handleGetProject,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/organizations\/([^/]+)\/projects\/([^/]+)$/,
    handler: handleUpdateProject,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/organizations\/([^/]+)\/projects\/([^/]+)$/,
    handler: handleDeleteProject,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/organizations\/([^/]+)\/projects$/,
    handler: handleCreateProject,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/organizations\/([^/]+)\/projects$/,
    handler: handleListProjects,
    auth: 'required',
  },
  {
    method: 'POST',
    pattern: /^\/api\/organizations\/([^/]+)\/transfer-ownership$/,
    handler: handleTransferOwnership,
    auth: 'required',
  },
  {
    method: 'GET',
    pattern: /^\/api\/organizations\/([^/]+)$/,
    handler: handleGetOrganization,
    auth: 'required',
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/organizations\/([^/]+)$/,
    handler: handleUpdateOrganization,
    auth: 'required',
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/organizations\/([^/]+)$/,
    handler: handleDeleteOrganization,
    auth: 'required',
  },
];

function methodAllowed(pathname: string, method: string): boolean {
  return (
    EXACT_ROUTES.some((r) => r.path === pathname && r.method !== method) ||
    PARAM_ROUTES.some((r) => r.pattern.test(pathname) && r.method !== method)
  );
}

export async function routeApiRequest(
  request: Request,
  ctx: ApiContext,
  logger: Logger,
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;

  const exact = EXACT_ROUTES.find((r) => r.method === request.method && r.path === pathname);
  let match: {
    handler: Handler | ParamHandler;
    auth: ExactRoute['auth'];
    params: string[];
  } | null = exact ? { handler: exact.handler, auth: exact.auth, params: [] } : null;

  if (!match) {
    for (const route of PARAM_ROUTES) {
      if (route.method !== request.method) continue;
      const m = route.pattern.exec(pathname);
      if (m) {
        match = { handler: route.handler, auth: route.auth, params: m.slice(1) };
        break;
      }
    }
  }

  if (!match) {
    if (methodAllowed(pathname, request.method)) {
      return jsonError('bad_request', 'Method not allowed');
    }
    return jsonError('not_found', 'Unknown API route');
  }
  if (match.auth === 'required' && !ctx.principal) {
    return jsonError('unauthorized', 'Authentication required');
  }

  try {
    return await match.handler(request, ctx, ...match.params);
  } catch (error) {
    try {
      return mapDomainError(error);
    } catch {
      logger.error('unhandled API error', {
        method: request.method,
        path: pathname,
        error: error instanceof Error ? error.message : String(error),
      });
      return jsonError('internal_error', 'An unexpected error occurred');
    }
  }
}

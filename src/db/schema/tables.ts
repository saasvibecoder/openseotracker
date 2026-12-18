import {
  sqliteTable,
  text,
  integer,
  uniqueIndex,
  index,
  primaryKey,
} from 'drizzle-orm/sqlite-core';

/**
 * Timestamps are stored as unix epoch seconds (integer). Use `nowSeconds()`
 * from `../clock` when writing them so tests can control time.
 */

export const users = sqliteTable(
  'users',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    emailVerifiedAt: integer('email_verified_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('users_email_unique').on(t.email)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: integer('expires_at').notNull(),
    lastSeenAt: integer('last_seen_at').notNull(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('sessions_token_hash_unique').on(t.tokenHash),
    index('sessions_user_id_idx').on(t.userId),
  ],
);

export const organizations = sqliteTable(
  'organizations',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('organizations_slug_unique').on(t.slug)],
);

export const memberships = sqliteTable(
  'memberships',
  {
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['owner', 'admin', 'member', 'viewer'] }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.userId] }),
    index('memberships_user_id_idx').on(t.userId),
  ],
);

export const projects = sqliteTable(
  'projects',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('projects_org_slug_unique').on(t.orgId, t.slug),
    index('projects_org_id_idx').on(t.orgId),
  ],
);

export const invitations = sqliteTable(
  'invitations',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    role: text('role', { enum: ['admin', 'member', 'viewer'] }).notNull(),
    status: text('status', { enum: ['pending', 'accepted', 'revoked', 'expired'] })
      .notNull()
      .default('pending'),
    invitedBy: text('invited_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: integer('expires_at').notNull(),
    acceptedAt: integer('accepted_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('invitations_token_hash_unique').on(t.tokenHash),
    index('invitations_org_email_idx').on(t.orgId, t.email),
  ],
);

export const auditEvents = sqliteTable(
  'audit_events',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    actorUserId: text('actor_user_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    metadata: text('metadata', { mode: 'json' }),
    ip: text('ip'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('audit_events_org_created_idx').on(t.orgId, t.createdAt)],
);

export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    status: text('status', {
      enum: ['pending', 'queued', 'running', 'completed', 'failed', 'cancelled'],
    })
      .notNull()
      .default('pending'),
    payload: text('payload', { mode: 'json' }).notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    idempotencyKey: text('idempotency_key'),
    queueMessageId: text('queue_message_id'),
    runAt: integer('run_at').notNull(),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
    failedAt: integer('failed_at'),
    error: text('error', { mode: 'json' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('jobs_idempotency_key_unique').on(t.idempotencyKey),
    index('jobs_status_run_at_idx').on(t.status, t.runAt),
    index('jobs_org_id_idx').on(t.orgId),
  ],
);

export const usageEvents = sqliteTable(
  'usage_events',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    metric: text('metric').notNull(),
    quantity: integer('quantity').notNull(),
    occurredAt: integer('occurred_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('usage_events_org_metric_idx').on(t.orgId, t.metric, t.occurredAt)],
);

export const keywordResearches = sqliteTable(
  'keyword_researches',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    seedKeyword: text('seed_keyword').notNull(),
    researchType: text('research_type', { enum: ['suggestions', 'metrics', 'serp'] }).notNull(),
    locationCode: integer('location_code').notNull(),
    locationName: text('location_name').notNull(),
    languageCode: text('language_code').notNull(),
    status: text('status', {
      enum: ['pending', 'running', 'completed', 'failed'],
    })
      .notNull()
      .default('pending'),
    totalResults: integer('total_results'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (t) => [
    index('keyword_researches_org_created_idx').on(t.orgId, t.createdAt),
    index('keyword_researches_org_type_idx').on(t.orgId, t.researchType),
    index('keyword_researches_project_idx').on(t.projectId),
  ],
);

export const keywordResults = sqliteTable(
  'keyword_results',
  {
    id: text('id').primaryKey(),
    researchId: text('research_id')
      .notNull()
      .references(() => keywordResearches.id, { onDelete: 'cascade' }),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    locationCode: integer('location_code').notNull(),
    languageCode: text('language_code').notNull(),
    searchVolume: integer('search_volume'),
    cpc: text('cpc'),
    cpcCurrency: text('cpc_currency'),
    competition: text('competition'),
    competitionLevel: text('competition_level'),
    searchIntent: text('search_intent'),
    monthlySearches: text('monthly_searches', { mode: 'json' }),
    keywordDifficulty: integer('keyword_difficulty'),
    provider: text('provider').notNull(),
    providerUpdatedAt: integer('provider_updated_at'),
    retrievedAt: integer('retrieved_at').notNull(),
  },
  (t) => [
    uniqueIndex('keyword_results_research_keyword_unique').on(t.researchId, t.keyword),
    index('keyword_results_org_idx').on(t.orgId),
    index('keyword_results_research_idx').on(t.researchId),
  ],
);

export const keywordMetricsSnapshots = sqliteTable(
  'keyword_metrics_snapshots',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    locationCode: integer('location_code').notNull(),
    languageCode: text('language_code').notNull(),
    searchVolume: integer('search_volume'),
    cpc: text('cpc'),
    cpcCurrency: text('cpc_currency'),
    competition: text('competition'),
    competitionLevel: text('competition_level'),
    searchIntent: text('search_intent'),
    provider: text('provider').notNull(),
    observedAt: integer('observed_at').notNull(),
  },
  (t) => [
    index('keyword_metrics_snapshots_org_keyword_idx').on(t.orgId, t.keyword, t.observedAt),
    index('keyword_metrics_snapshots_project_idx').on(t.projectId),
  ],
);

export const serpSnapshots = sqliteTable(
  'serp_snapshots',
  {
    id: text('id').primaryKey(),
    researchId: text('research_id')
      .notNull()
      .references(() => keywordResearches.id, { onDelete: 'cascade' }),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    locationCode: integer('location_code').notNull(),
    languageCode: text('language_code').notNull(),
    device: text('device').notNull(),
    totalResults: integer('total_results'),
    retrievedAt: integer('retrieved_at').notNull(),
  },
  (t) => [
    index('serp_snapshots_org_idx').on(t.orgId),
    index('serp_snapshots_research_idx').on(t.researchId),
  ],
);

export const serpItems = sqliteTable(
  'serp_items',
  {
    id: text('id').primaryKey(),
    serpSnapshotId: text('serp_snapshot_id')
      .notNull()
      .references(() => serpSnapshots.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    type: text('type').notNull(),
    title: text('title'),
    url: text('url'),
    domain: text('domain'),
    description: text('description'),
    displayedUrl: text('displayed_url'),
    breadcrumb: text('breadcrumb'),
    additionalData: text('additional_data', { mode: 'json' }),
  },
  (t) => [
    uniqueIndex('serp_items_snapshot_position_unique').on(t.serpSnapshotId, t.position),
    index('serp_items_snapshot_idx').on(t.serpSnapshotId),
  ],
);

export const providerUsageEvents = sqliteTable(
  'provider_usage_events',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    provider: text('provider').notNull(),
    endpoint: text('endpoint').notNull(),
    requestId: text('request_id'),
    operationType: text('operation_type').notNull(),
    requestedCount: integer('requested_count'),
    returnedCount: integer('returned_count'),
    providerCost: text('provider_cost'),
    currency: text('currency'),
    durationMs: integer('duration_ms'),
    status: text('status', { enum: ['success', 'error'] }).notNull(),
    errorCode: text('error_code'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('provider_usage_events_org_created_idx').on(t.orgId, t.createdAt),
    index('provider_usage_events_org_endpoint_idx').on(t.orgId, t.endpoint),
    index('provider_usage_events_project_idx').on(t.projectId),
  ],
);

export const researchExports = sqliteTable(
  'research_exports',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    researchId: text('research_id')
      .notNull()
      .references(() => keywordResearches.id, { onDelete: 'cascade' }),
    format: text('format', { enum: ['csv'] })
      .notNull()
      .default('csv'),
    status: text('status', { enum: ['pending', 'completed', 'failed'] })
      .notNull()
      .default('pending'),
    storageKey: text('storage_key'),
    fileName: text('file_name'),
    rowCount: integer('row_count'),
    fileSize: integer('file_size'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (t) => [
    index('research_exports_org_created_idx').on(t.orgId, t.createdAt),
    index('research_exports_research_idx').on(t.researchId),
  ],
);

export const rankTrackingConfigs = sqliteTable(
  'rank_tracking_configs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    targetDomain: text('target_domain').notNull(),
    searchEngine: text('search_engine').notNull().default('google'),
    locationCode: integer('location_code').notNull(),
    locationName: text('location_name').notNull(),
    languageCode: text('language_code').notNull(),
    deviceType: text('device_type', { enum: ['desktop', 'mobile'] }).notNull(),
    frequency: text('frequency', { enum: ['daily', 'weekly'] }).notNull(),
    observationDepth: integer('observation_depth').notNull().default(100),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    nextRunAt: integer('next_run_at'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('rank_tracking_configs_org_idx').on(t.orgId),
    index('rank_tracking_configs_project_idx').on(t.projectId),
    index('rank_tracking_configs_due_idx').on(t.status, t.nextRunAt),
  ],
);

export const trackedKeywords = sqliteTable(
  'tracked_keywords',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    trackingConfigId: text('tracking_config_id')
      .notNull()
      .references(() => rankTrackingConfigs.id, { onDelete: 'cascade' }),
    keyword: text('keyword').notNull(),
    normalizedKeyword: text('normalized_keyword').notNull(),
    sourceResearchId: text('source_research_id').references(() => keywordResearches.id, {
      onDelete: 'set null',
    }),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    tags: text('tags', { mode: 'json' }).notNull().default([]),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('tracked_keywords_config_keyword_unique').on(
      t.trackingConfigId,
      t.normalizedKeyword,
    ),
    index('tracked_keywords_config_idx').on(t.trackingConfigId, t.status),
    index('tracked_keywords_org_idx').on(t.orgId),
  ],
);

export const rankSnapshots = sqliteTable(
  'rank_snapshots',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    trackingConfigId: text('tracking_config_id')
      .notNull()
      .references(() => rankTrackingConfigs.id, { onDelete: 'cascade' }),
    trackedKeywordId: text('tracked_keyword_id')
      .notNull()
      .references(() => trackedKeywords.id, { onDelete: 'cascade' }),
    observedAt: integer('observed_at').notNull(),
    found: integer('found', { mode: 'boolean' }).notNull(),
    position: integer('position'),
    rankingUrl: text('ranking_url'),
    rankingDomain: text('ranking_domain'),
    observationDepth: integer('observation_depth').notNull(),
    deviceType: text('device_type').notNull(),
    locationCode: integer('location_code').notNull(),
    languageCode: text('language_code').notNull(),
    provider: text('provider').notNull(),
    providerTaskId: text('provider_task_id'),
    providerCost: text('provider_cost'),
    currency: text('currency'),
    status: text('status', { enum: ['success', 'error'] }).notNull(),
    errorCode: text('error_code'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('rank_snapshots_keyword_observed_idx').on(t.trackedKeywordId, t.observedAt),
    index('rank_snapshots_config_observed_idx').on(t.trackingConfigId, t.observedAt),
    index('rank_snapshots_org_idx').on(t.orgId),
  ],
);

export const rankSerpItems = sqliteTable(
  'rank_serp_items',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    rankSnapshotId: text('rank_snapshot_id')
      .notNull()
      .references(() => rankSnapshots.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    resultType: text('result_type').notNull(),
    title: text('title'),
    url: text('url'),
    domain: text('domain'),
    description: text('description'),
    additionalData: text('additional_data', { mode: 'json' }),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('rank_serp_items_snapshot_position_unique').on(t.rankSnapshotId, t.position),
    index('rank_serp_items_domain_idx').on(t.rankSnapshotId, t.domain),
  ],
);

export const trackedCompetitors = sqliteTable(
  'tracked_competitors',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    trackingConfigId: text('tracking_config_id')
      .notNull()
      .references(() => rankTrackingConfigs.id, { onDelete: 'cascade' }),
    domain: text('domain').notNull(),
    displayName: text('display_name'),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('tracked_competitors_config_domain_unique').on(t.trackingConfigId, t.domain),
    index('tracked_competitors_org_idx').on(t.orgId),
  ],
);

export const rankAlertRules = sqliteTable(
  'rank_alert_rules',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    trackingConfigId: text('tracking_config_id')
      .notNull()
      .references(() => rankTrackingConfigs.id, { onDelete: 'cascade' }),
    trackedKeywordId: text('tracked_keyword_id').references(() => trackedKeywords.id, {
      onDelete: 'cascade',
    }),
    alertType: text('alert_type', {
      enum: [
        'position_gained',
        'position_lost',
        'entered_top_3',
        'entered_top_10',
        'dropped_out_top_10',
        'domain_not_found',
        'competitor_overtook',
      ],
    }).notNull(),
    threshold: integer('threshold'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('rank_alert_rules_config_idx').on(t.trackingConfigId, t.enabled),
    index('rank_alert_rules_org_idx').on(t.orgId),
  ],
);

export const rankAlertEvents = sqliteTable(
  'rank_alert_events',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    alertRuleId: text('alert_rule_id')
      .notNull()
      .references(() => rankAlertRules.id, { onDelete: 'cascade' }),
    trackedKeywordId: text('tracked_keyword_id')
      .notNull()
      .references(() => trackedKeywords.id, { onDelete: 'cascade' }),
    rankSnapshotId: text('rank_snapshot_id')
      .notNull()
      .references(() => rankSnapshots.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    previousPosition: integer('previous_position'),
    currentPosition: integer('current_position'),
    message: text('message').notNull(),
    acknowledgedAt: integer('acknowledged_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('rank_alert_events_dedup_unique').on(
      t.alertRuleId,
      t.trackedKeywordId,
      t.rankSnapshotId,
      t.eventType,
    ),
    index('rank_alert_events_org_created_idx').on(t.orgId, t.createdAt),
    index('rank_alert_events_config_idx').on(t.projectId),
  ],
);

export const rankTrackingSchedules = sqliteTable(
  'rank_tracking_schedules',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    trackingConfigId: text('tracking_config_id')
      .notNull()
      .references(() => rankTrackingConfigs.id, { onDelete: 'cascade' }),
    nextRunAt: integer('next_run_at').notNull(),
    lastRunAt: integer('last_run_at'),
    frequency: text('frequency', { enum: ['daily', 'weekly'] }).notNull(),
    status: text('status', { enum: ['scheduled', 'paused'] })
      .notNull()
      .default('scheduled'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('rank_tracking_schedules_config_unique').on(t.trackingConfigId),
    index('rank_tracking_schedules_due_idx').on(t.status, t.nextRunAt),
  ],
);

export const rankExports = sqliteTable(
  'rank_exports',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    trackingConfigId: text('tracking_config_id')
      .notNull()
      .references(() => rankTrackingConfigs.id, { onDelete: 'cascade' }),
    format: text('format', { enum: ['csv'] })
      .notNull()
      .default('csv'),
    status: text('status', { enum: ['pending', 'completed', 'failed'] })
      .notNull()
      .default('pending'),
    storageKey: text('storage_key'),
    fileName: text('file_name'),
    rowCount: integer('row_count'),
    fileSize: integer('file_size'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (t) => [
    index('rank_exports_org_created_idx').on(t.orgId, t.createdAt),
    index('rank_exports_config_idx').on(t.trackingConfigId),
  ],
);

// ---------------------------------------------------------------------------
// Phase 5: Technical SEO site audits
// ---------------------------------------------------------------------------

export const siteAuditConfigs = sqliteTable(
  'site_audit_configs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    targetUrl: text('target_url').notNull(),
    normalizedDomain: text('normalized_domain').notNull(),
    crawlLimit: integer('crawl_limit').notNull().default(100),
    maxDepth: integer('max_depth').notNull().default(3),
    includeSubdomains: integer('include_subdomains', { mode: 'boolean' }).notNull().default(false),
    respectRobots: integer('respect_robots', { mode: 'boolean' }).notNull().default(true),
    sitemapUrl: text('sitemap_url'),
    excludedPaths: text('excluded_paths', { mode: 'json' }).$type<string[]>().notNull().default([]),
    includedPaths: text('included_paths', { mode: 'json' }).$type<string[]>().notNull().default([]),
    crawlFrequency: text('crawl_frequency', { enum: ['manual', 'daily', 'weekly'] })
      .notNull()
      .default('manual'),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('site_audit_configs_org_idx').on(t.orgId, t.createdAt),
    index('site_audit_configs_project_idx').on(t.projectId),
  ],
);

export const siteAuditRuns = sqliteTable(
  'site_audit_runs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('config_id')
      .notNull()
      .references(() => siteAuditConfigs.id, { onDelete: 'cascade' }),
    status: text('status', {
      enum: ['pending', 'running', 'completed', 'failed', 'canceled'],
    })
      .notNull()
      .default('pending'),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
    discoveredPages: integer('discovered_pages').notNull().default(0),
    crawledPages: integer('crawled_pages').notNull().default(0),
    failedPages: integer('failed_pages').notNull().default(0),
    totalIssues: integer('total_issues').notNull().default(0),
    criticalIssues: integer('critical_issues').notNull().default(0),
    highIssues: integer('high_issues').notNull().default(0),
    mediumIssues: integer('medium_issues').notNull().default(0),
    lowIssues: integer('low_issues').notNull().default(0),
    durationMs: integer('duration_ms'),
    errorMessage: text('error_message'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('site_audit_runs_org_idx').on(t.orgId, t.createdAt),
    index('site_audit_runs_config_idx').on(t.configId, t.createdAt),
    index('site_audit_runs_status_idx').on(t.status),
  ],
);

export const siteAuditPages = sqliteTable(
  'site_audit_pages',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    auditId: text('audit_id')
      .notNull()
      .references(() => siteAuditRuns.id, { onDelete: 'cascade' }),
    url: text('url').notNull(),
    normalizedUrl: text('normalized_url').notNull(),
    parentUrl: text('parent_url'),
    canonicalUrl: text('canonical_url'),
    httpStatus: integer('http_status'),
    contentType: text('content_type'),
    title: text('title'),
    metaDescription: text('meta_description'),
    h1: text('h1'),
    robotsDirectives: text('robots_directives', { mode: 'json' })
      .$type<string[] | null>()
      .default(null),
    wordCount: integer('word_count'),
    responseTimeMs: integer('response_time_ms'),
    contentSize: integer('content_size'),
    crawlDepth: integer('crawl_depth'),
    isIndexable: integer('is_indexable', { mode: 'boolean' }),
    discoveredFrom: text('discovered_from'),
    crawledAt: integer('crawled_at'),
  },
  (t) => [
    index('site_audit_pages_audit_idx').on(t.auditId),
    index('site_audit_pages_url_idx').on(t.auditId, t.normalizedUrl),
    index('site_audit_pages_org_idx').on(t.orgId),
    uniqueIndex('site_audit_pages_audit_url_uq').on(t.auditId, t.normalizedUrl),
  ],
);

export const siteAuditIssues = sqliteTable(
  'site_audit_issues',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    auditId: text('audit_id')
      .notNull()
      .references(() => siteAuditRuns.id, { onDelete: 'cascade' }),
    pageId: text('page_id').references(() => siteAuditPages.id, { onDelete: 'set null' }),
    issueType: text('issue_type').notNull(),
    category: text('category', {
      enum: ['http_indexing', 'metadata', 'headings', 'content', 'links', 'images', 'performance'],
    }).notNull(),
    severity: text('severity', { enum: ['critical', 'high', 'medium', 'low'] }).notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    evidence: text('evidence'),
    recommendation: text('recommendation'),
    status: text('status', { enum: ['open', 'resolved', 'ignored', 'reopened'] })
      .notNull()
      .default('open'),
    fingerprint: text('fingerprint').notNull(),
    internalNotes: text('internal_notes'),
    firstDetectedAt: integer('first_detected_at').notNull(),
    lastDetectedAt: integer('last_detected_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('site_audit_issues_audit_idx').on(t.auditId),
    index('site_audit_issues_fingerprint_idx').on(t.auditId, t.fingerprint),
    uniqueIndex('site_audit_issues_uq').on(t.auditId, t.fingerprint),
    index('site_audit_issues_org_idx').on(t.orgId),
    index('site_audit_issues_severity_idx').on(t.auditId, t.severity),
  ],
);

export const siteAuditLinks = sqliteTable(
  'site_audit_links',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    auditId: text('audit_id')
      .notNull()
      .references(() => siteAuditRuns.id, { onDelete: 'cascade' }),
    sourcePageId: text('source_page_id')
      .notNull()
      .references(() => siteAuditPages.id, { onDelete: 'cascade' }),
    destinationUrl: text('destination_url').notNull(),
    destinationPageId: text('destination_page_id').references(() => siteAuditPages.id, {
      onDelete: 'set null',
    }),
    linkType: text('link_type', { enum: ['internal', 'external'] }).notNull(),
    anchorText: text('anchor_text'),
    isFollow: integer('is_follow', { mode: 'boolean' }).notNull().default(true),
    httpStatus: integer('http_status'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('site_audit_links_audit_idx').on(t.auditId),
    index('site_audit_links_source_idx').on(t.sourcePageId),
    index('site_audit_links_dest_idx').on(t.auditId, t.destinationUrl),
  ],
);

export const siteAuditSitemaps = sqliteTable(
  'site_audit_sitemaps',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    auditId: text('audit_id')
      .notNull()
      .references(() => siteAuditRuns.id, { onDelete: 'cascade' }),
    sitemapUrl: text('sitemap_url').notNull(),
    sitemapType: text('sitemap_type', { enum: ['index', 'urlset', 'unknown'] })
      .notNull()
      .default('unknown'),
    status: text('status', { enum: ['ok', 'failed', 'skipped'] })
      .notNull()
      .default('ok'),
    discoveredUrls: integer('discovered_urls').notNull().default(0),
    validUrls: integer('valid_urls').notNull().default(0),
    errorMessage: text('error_message'),
    retrievedAt: integer('retrieved_at').notNull(),
  },
  (t) => [
    index('site_audit_sitemaps_audit_idx').on(t.auditId),
    index('site_audit_sitemaps_org_idx').on(t.orgId),
  ],
);

export const siteAuditReports = sqliteTable(
  'site_audit_reports',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    auditId: text('audit_id')
      .notNull()
      .references(() => siteAuditRuns.id, { onDelete: 'cascade' }),
    reportFormat: text('report_format', {
      enum: ['csv_issues', 'csv_pages', 'pdf', 'json'],
    }).notNull(),
    storageKey: text('storage_key'),
    fileSize: integer('file_size'),
    status: text('status', { enum: ['pending', 'completed', 'failed'] })
      .notNull()
      .default('pending'),
    generatedAt: integer('generated_at'),
    expiresAt: integer('expires_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('site_audit_reports_audit_idx').on(t.auditId),
    index('site_audit_reports_org_idx').on(t.orgId, t.createdAt),
  ],
);

// ---------------------------------------------------------------------------
// Phase 6: Backlink analysis (DataForSEO Backlinks API)
// ---------------------------------------------------------------------------

export const backlinkConfigs = sqliteTable(
  'backlink_configs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    targetDomain: text('target_domain').notNull(),
    normalizedDomain: text('normalized_domain').notNull(),
    targetType: text('target_type', { enum: ['domain', 'subdomain', 'page'] })
      .notNull()
      .default('domain'),
    domainMatchingMode: text('domain_matching_mode', {
      enum: ['exact', 'subdomain'],
    })
      .notNull()
      .default('subdomain'),
    includeSubdomains: integer('include_subdomains', { mode: 'boolean' }).notNull().default(true),
    includeIndirectLinks: integer('include_indirect_links', { mode: 'boolean' })
      .notNull()
      .default(false),
    backlinkStatusType: text('backlink_status_type', {
      enum: ['all', 'live', 'lost'],
    })
      .notNull()
      .default('live'),
    frequency: text('frequency', { enum: ['daily', 'weekly', 'manual'] })
      .notNull()
      .default('weekly'),
    maxBacklinks: integer('max_backlinks').notNull().default(100),
    maxReferringDomains: integer('max_referring_domains').notNull().default(100),
    maxAnchors: integer('max_anchors').notNull().default(100),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    nextRunAt: integer('next_run_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('backlink_configs_due_idx').on(t.status, t.nextRunAt),
    index('backlink_configs_org_idx').on(t.orgId, t.createdAt),
    index('backlink_configs_project_idx').on(t.projectId),
    index('backlink_configs_domain_idx').on(t.normalizedDomain),
  ],
);

export const backlinkAnalysisRuns = sqliteTable(
  'backlink_analysis_runs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    targetDomain: text('target_domain').notNull(),
    runType: text('run_type', {
      enum: [
        'summary',
        'full_backlink_analysis',
        'referring_domains',
        'anchors',
        'competitor_discovery',
        'backlink_gap',
        'historical_analysis',
      ],
    }).notNull(),
    status: text('status', {
      enum: ['pending', 'running', 'completed', 'failed'],
    })
      .notNull()
      .default('pending'),
    provider: text('provider').notNull().default('dataforseo'),
    providerTaskId: text('provider_task_id'),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('backlink_runs_config_idx').on(t.configId, t.createdAt),
    index('backlink_runs_org_idx').on(t.orgId),
  ],
);

export const backlinkSummarySnapshots = sqliteTable(
  'backlink_summary_snapshots',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    runId: text('analysis_run_id')
      .notNull()
      .references(() => backlinkAnalysisRuns.id, { onDelete: 'cascade' }),
    observedAt: integer('observed_at').notNull(),
    backlinks: integer('backlinks'),
    referringDomains: integer('referring_domains'),
    referringMainDomains: integer('referring_main_domains'),
    referringPages: integer('referring_pages'),
    referringIps: integer('referring_ips'),
    referringSubnets: integer('referring_subnets'),
    dofollowBacklinks: integer('dofollow_backlinks'),
    nofollowBacklinks: integer('nofollow_backlinks'),
    brokenBacklinks: integer('broken_backlinks'),
    brokenPages: integer('broken_pages'),
    newBacklinks: integer('new_backlinks'),
    lostBacklinks: integer('lost_backlinks'),
    backlinkRank: integer('backlink_rank'),
    backlinkSpamScore: integer('backlink_spam_score'),
    targetSpamScore: integer('target_spam_score'),
    additionalMetrics: text('additional_metrics', { mode: 'json' }),
    provider: text('provider').notNull().default('dataforseo'),
    providerDataDate: text('provider_data_date'),
    providerCost: text('provider_cost'),
    currency: text('currency'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('backlink_summary_config_idx').on(t.configId, t.observedAt),
    index('backlink_summary_org_idx').on(t.orgId),
  ],
);

export const backlinks = sqliteTable(
  'backlinks',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    runId: text('analysis_run_id')
      .notNull()
      .references(() => backlinkAnalysisRuns.id, { onDelete: 'cascade' }),
    dedupKey: text('dedup_key').notNull(),
    sourceUrl: text('source_url').notNull(),
    sourceDomain: text('source_domain').notNull(),
    targetUrl: text('target_url').notNull(),
    anchorText: text('anchor_text'),
    linkType: text('link_type'),
    linkAttributes: text('link_attributes', { mode: 'json' }),
    dofollow: integer('dofollow', { mode: 'boolean' }),
    backlinkRank: integer('backlink_rank'),
    pageFromRank: integer('page_from_rank'),
    domainFromRank: integer('domain_from_rank'),
    spamScore: integer('spam_score'),
    semanticLocation: text('semantic_location'),
    isNew: integer('is_new', { mode: 'boolean' }),
    isLost: integer('is_lost', { mode: 'boolean' }),
    isBroken: integer('is_broken', { mode: 'boolean' }),
    firstSeen: text('first_seen'),
    lastSeen: text('last_seen'),
    providerData: text('provider_data', { mode: 'json' }),
    observedAt: integer('observed_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('backlinks_dedup_idx').on(t.configId, t.dedupKey),
    index('backlinks_config_source_idx').on(t.configId, t.sourceDomain),
    index('backlinks_config_status_idx').on(t.configId, t.observedAt),
    index('backlinks_org_idx').on(t.orgId),
  ],
);

export const referringDomains = sqliteTable(
  'referring_domains',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    runId: text('analysis_run_id')
      .notNull()
      .references(() => backlinkAnalysisRuns.id, { onDelete: 'cascade' }),
    domain: text('domain').notNull(),
    normalizedDomain: text('normalized_domain').notNull(),
    domainRank: integer('domain_rank'),
    backlinksCount: integer('backlinks_count'),
    referringPagesCount: integer('referring_pages_count'),
    dofollowCount: integer('dofollow_count'),
    nofollowCount: integer('nofollow_count'),
    spamScore: integer('spam_score'),
    country: text('country'),
    tld: text('tld'),
    platformType: text('platform_type'),
    firstSeen: text('first_seen'),
    lastSeen: text('last_seen'),
    observedAt: integer('observed_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('referring_domains_dedup_idx').on(t.configId, t.runId, t.normalizedDomain),
    index('referring_domains_config_idx').on(t.configId, t.domainRank),
    index('referring_domains_org_idx').on(t.orgId),
  ],
);

export const anchorTextSnapshots = sqliteTable(
  'anchor_text_snapshots',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    runId: text('analysis_run_id')
      .notNull()
      .references(() => backlinkAnalysisRuns.id, { onDelete: 'cascade' }),
    anchorText: text('anchor_text').notNull(),
    normalizedAnchor: text('normalized_anchor').notNull(),
    anchorCategory: text('anchor_category'),
    backlinksCount: integer('backlinks_count'),
    referringDomainsCount: integer('referring_domains_count'),
    dofollowCount: integer('dofollow_count'),
    nofollowCount: integer('nofollow_count'),
    observedAt: integer('observed_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('anchor_snapshots_dedup_idx').on(t.configId, t.runId, t.normalizedAnchor),
    index('anchor_snapshots_config_idx').on(t.configId, t.observedAt),
  ],
);

export const backlinkCompetitorProfiles = sqliteTable(
  'backlink_competitor_profiles',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    competitorId: text('competitor_id'),
    domain: text('domain').notNull(),
    normalizedDomain: text('normalized_domain').notNull(),
    discoverySource: text('discovery_source', {
      enum: ['manual', 'provider_discovery', 'rank_tracking'],
    })
      .notNull()
      .default('manual'),
    classification: text('classification', {
      enum: ['direct', 'intersecting', 'monitoring'],
    })
      .notNull()
      .default('monitoring'),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    summary: text('summary', { mode: 'json' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('backlink_competitors_dedup_idx').on(t.configId, t.normalizedDomain),
    index('backlink_competitors_config_idx').on(t.configId),
  ],
);

export const backlinkGapSnapshots = sqliteTable(
  'backlink_gap_snapshots',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    runId: text('analysis_run_id')
      .notNull()
      .references(() => backlinkAnalysisRuns.id, { onDelete: 'cascade' }),
    competitorId: text('competitor_id'),
    competitorDomain: text('competitor_domain'),
    referringDomain: text('referring_domain').notNull(),
    normalizedReferringDomain: text('normalized_referring_domain').notNull(),
    sourceUrl: text('source_url'),
    anchorText: text('anchor_text'),
    dofollow: integer('dofollow', { mode: 'boolean' }),
    targetLinkExists: integer('target_link_exists', { mode: 'boolean' }).notNull().default(false),
    competitorLinkExists: integer('competitor_link_exists', {
      mode: 'boolean',
    })
      .notNull()
      .default(true),
    referringDomainRank: integer('referring_domain_rank'),
    backlinkCount: integer('backlink_count'),
    spamScore: integer('spam_score'),
    firstSeen: text('first_seen'),
    lastSeen: text('last_seen'),
    observedAt: integer('observed_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('backlink_gaps_dedup_idx').on(t.configId, t.runId, t.normalizedReferringDomain),
    index('backlink_gaps_config_idx').on(t.configId, t.observedAt),
  ],
);

export const backlinkOpportunities = sqliteTable(
  'backlink_opportunities',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    referringDomain: text('referring_domain').notNull(),
    normalizedReferringDomain: text('normalized_referring_domain').notNull(),
    sourceUrl: text('source_url'),
    competitorId: text('competitor_id'),
    opportunityType: text('opportunity_type', {
      enum: [
        'competitor_only_domain',
        'multi_competitor_domain',
        'shared_domain_growth',
        'broken_link_replacement',
      ],
    }).notNull(),
    opportunityScore: integer('opportunity_score'),
    scoreVersion: text('score_version').notNull().default('v1'),
    status: text('status', {
      enum: ['new', 'reviewing', 'contacted', 'acquired', 'rejected', 'archived'],
    })
      .notNull()
      .default('new'),
    priority: text('priority', { enum: ['low', 'medium', 'high'] })
      .notNull()
      .default('medium'),
    notes: text('notes'),
    assignedTo: text('assigned_to'),
    discoveredAt: integer('discovered_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('backlink_opportunities_dedup_idx').on(
      t.configId,
      t.normalizedReferringDomain,
      t.opportunityType,
    ),
    index('backlink_opportunities_config_idx').on(t.configId, t.status),
    index('backlink_opportunities_org_idx').on(t.orgId),
  ],
);

export const backlinkTrackingSchedules = sqliteTable(
  'backlink_tracking_schedules',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    frequency: text('frequency', { enum: ['daily', 'weekly'] }).notNull(),
    nextRunAt: integer('next_run_at').notNull(),
    lastRunAt: integer('last_run_at'),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('backlink_schedules_config_idx').on(t.configId),
    index('backlink_schedules_due_idx').on(t.status, t.nextRunAt),
  ],
);

export const backlinkAlertRules = sqliteTable(
  'backlink_alert_rules',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    alertType: text('alert_type', {
      enum: [
        'backlink_loss',
        'backlink_gain',
        'referring_domain_loss',
        'new_referring_domain',
        'dofollow_loss',
        'competitor_growth',
        'spam_score_increase',
        'broken_backlink',
      ],
    }).notNull(),
    threshold: integer('threshold').notNull().default(3),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('backlink_alert_rules_config_idx').on(t.configId, t.enabled)],
);

export const backlinkAlertEvents = sqliteTable(
  'backlink_alert_events',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    ruleId: text('alert_rule_id')
      .notNull()
      .references(() => backlinkAlertRules.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    eventType: text('event_type').notNull(),
    metric: text('metric').notNull(),
    previousValue: integer('previous_value'),
    currentValue: integer('current_value'),
    dedupKey: text('dedup_key').notNull(),
    acknowledged: integer('acknowledged', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('backlink_alert_events_dedup_idx').on(t.ruleId, t.dedupKey),
    index('backlink_alert_events_config_idx').on(t.configId, t.createdAt),
  ],
);

export const backlinkExports = sqliteTable(
  'backlink_exports',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    exportKind: text('export_kind', {
      enum: ['backlinks', 'referring_domains', 'anchors', 'gaps', 'opportunities'],
    }).notNull(),
    format: text('format', { enum: ['csv'] })
      .notNull()
      .default('csv'),
    status: text('status', { enum: ['pending', 'completed', 'failed'] })
      .notNull()
      .default('pending'),
    storageKey: text('storage_key'),
    fileName: text('file_name'),
    rowCount: integer('row_count'),
    fileSize: integer('file_size'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (t) => [
    index('backlink_exports_org_idx').on(t.orgId, t.createdAt),
    index('backlink_exports_config_idx').on(t.configId),
  ],
);

export const backlinkProviderHistory = sqliteTable(
  'backlink_provider_history',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('backlink_config_id')
      .notNull()
      .references(() => backlinkConfigs.id, { onDelete: 'cascade' }),
    runId: text('analysis_run_id')
      .notNull()
      .references(() => backlinkAnalysisRuns.id, { onDelete: 'cascade' }),
    endpoint: text('endpoint').notNull(),
    targetDomain: text('target_domain').notNull(),
    /** Provider observation date (YYYY-MM-DD), from DataForSEO. */
    observedDate: text('observed_date').notNull(),
    metrics: text('metrics', { mode: 'json' }).notNull(),
    provider: text('provider').notNull().default('dataforseo'),
    retrievedAt: integer('retrieved_at').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('backlink_provider_history_dedup_idx').on(t.configId, t.endpoint, t.observedDate),
    index('backlink_provider_history_config_idx').on(t.configId, t.observedDate),
  ],
);

// ---------------------------------------------------------------------------
// Phase 7 — AI provider layer, AI visibility, assistant, MCP
// ---------------------------------------------------------------------------

/**
 * Organization-level AI provider configuration. API keys are encrypted at
 * rest (AES-GCM with ENCRYPTION_KEY, Doc/AI-INTEGRATION.md §2) and are never
 * returned in API responses.
 */
export const aiProviderConfigs = sqliteTable(
  'ai_provider_configs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider', {
      enum: ['openai', 'anthropic', 'gemini', 'openai_compatible'],
    }).notNull(),
    label: text('label').notNull(),
    encryptedApiKey: text('encrypted_api_key').notNull(),
    keyPreview: text('key_preview').notNull(),
    baseUrl: text('base_url'),
    defaultModel: text('default_model'),
    enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
    lastTestedAt: integer('last_tested_at'),
    lastTestStatus: text('last_test_status', { enum: ['success', 'error'] }),
    lastTestError: text('last_test_error'),
    createdBy: text('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('ai_provider_configs_org_provider_idx').on(t.orgId, t.provider, t.label),
    index('ai_provider_configs_org_idx').on(t.orgId),
  ],
);

/** Monitored AI-visibility configuration per project. */
export const aiVisibilityConfigs = sqliteTable(
  'ai_visibility_configs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    targetBrand: text('target_brand').notNull(),
    targetDomain: text('target_domain').notNull(),
    normalizedDomain: text('normalized_domain').notNull(),
    /** Engine provider ids (ai_provider_configs.provider values) to query. */
    engines: text('engines', { mode: 'json' }).notNull(),
    frequency: text('frequency', { enum: ['daily', 'weekly', 'manual'] })
      .notNull()
      .default('weekly'),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    nextRunAt: integer('next_run_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('ai_visibility_configs_due_idx').on(t.status, t.nextRunAt),
    index('ai_visibility_configs_org_idx').on(t.orgId, t.createdAt),
    index('ai_visibility_configs_project_idx').on(t.projectId),
  ],
);

/** Monitored prompts per config; unique per (config, normalized prompt). */
export const aiVisibilityPrompts = sqliteTable(
  'ai_visibility_prompts',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('ai_visibility_config_id')
      .notNull()
      .references(() => aiVisibilityConfigs.id, { onDelete: 'cascade' }),
    prompt: text('prompt').notNull(),
    normalizedPrompt: text('normalized_prompt').notNull(),
    category: text('category', {
      enum: ['branded', 'comparison', 'recommendation', 'informational'],
    })
      .notNull()
      .default('informational'),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('ai_visibility_prompts_unique_idx').on(t.configId, t.normalizedPrompt),
    index('ai_visibility_prompts_config_idx').on(t.configId, t.status),
  ],
);

/** One visibility research execution: prompts × engines. */
export const aiVisibilityRuns = sqliteTable(
  'ai_visibility_runs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('ai_visibility_config_id')
      .notNull()
      .references(() => aiVisibilityConfigs.id, { onDelete: 'cascade' }),
    runType: text('run_type', { enum: ['manual', 'scheduled'] })
      .notNull()
      .default('manual'),
    status: text('status', { enum: ['pending', 'running', 'completed', 'failed'] })
      .notNull()
      .default('pending'),
    promptsTotal: integer('prompts_total').notNull().default(0),
    responsesTotal: integer('responses_total').notNull().default(0),
    responsesFailed: integer('responses_failed').notNull().default(0),
    mentionsTotal: integer('mentions_total').notNull().default(0),
    citationsTotal: integer('citations_total').notNull().default(0),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    errorMessage: text('error_message'),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('ai_visibility_runs_config_idx').on(t.configId, t.createdAt),
    index('ai_visibility_runs_org_idx').on(t.orgId),
  ],
);

/** Immutable per-(prompt, engine) AI response. */
export const aiVisibilityResponses = sqliteTable(
  'ai_visibility_responses',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    runId: text('ai_visibility_run_id')
      .notNull()
      .references(() => aiVisibilityRuns.id, { onDelete: 'cascade' }),
    promptId: text('ai_visibility_prompt_id')
      .notNull()
      .references(() => aiVisibilityPrompts.id, { onDelete: 'cascade' }),
    engine: text('engine').notNull(),
    model: text('model'),
    responseText: text('response_text').notNull(),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    latencyMs: integer('latency_ms'),
    status: text('status', { enum: ['success', 'error'] }).notNull(),
    errorCode: text('error_code'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ai_visibility_responses_dedup_idx').on(t.runId, t.promptId, t.engine),
    index('ai_visibility_responses_run_idx').on(t.runId),
  ],
);

/** Brand/competitor mentions detected in a response. */
export const aiVisibilityMentions = sqliteTable(
  'ai_visibility_mentions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    runId: text('ai_visibility_run_id')
      .notNull()
      .references(() => aiVisibilityRuns.id, { onDelete: 'cascade' }),
    responseId: text('ai_visibility_response_id')
      .notNull()
      .references(() => aiVisibilityResponses.id, { onDelete: 'cascade' }),
    engine: text('engine').notNull(),
    mentionType: text('mention_type', { enum: ['brand', 'competitor'] }).notNull(),
    name: text('name').notNull(),
    sentiment: text('sentiment', {
      enum: ['positive', 'neutral', 'negative'],
    }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ai_visibility_mentions_dedup_idx').on(t.responseId, t.mentionType, t.name),
    index('ai_visibility_mentions_run_idx').on(t.runId),
  ],
);

/** URLs cited by an AI engine in a response. */
export const aiVisibilityCitations = sqliteTable(
  'ai_visibility_citations',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    runId: text('ai_visibility_run_id')
      .notNull()
      .references(() => aiVisibilityRuns.id, { onDelete: 'cascade' }),
    responseId: text('ai_visibility_response_id')
      .notNull()
      .references(() => aiVisibilityResponses.id, { onDelete: 'cascade' }),
    engine: text('engine').notNull(),
    url: text('url').notNull(),
    normalizedDomain: text('normalized_domain').notNull(),
    isTargetDomain: integer('is_target_domain', { mode: 'boolean' }).notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ai_visibility_citations_dedup_idx').on(t.responseId, t.url),
    index('ai_visibility_citations_run_idx').on(t.runId),
  ],
);

/** Competitor brands/domains tracked for visibility comparison. */
export const aiVisibilityCompetitors = sqliteTable(
  'ai_visibility_competitors',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    configId: text('ai_visibility_config_id')
      .notNull()
      .references(() => aiVisibilityConfigs.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    domain: text('domain'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('ai_visibility_competitors_unique_idx').on(t.configId, t.normalizedName),
    index('ai_visibility_competitors_config_idx').on(t.configId),
  ],
);

/** Cron bookkeeping per visibility config. */
export const aiVisibilitySchedules = sqliteTable(
  'ai_visibility_schedules',
  {
    id: text('id').primaryKey(),
    configId: text('ai_visibility_config_id')
      .notNull()
      .references(() => aiVisibilityConfigs.id, { onDelete: 'cascade' }),
    frequency: text('frequency', { enum: ['daily', 'weekly'] }).notNull(),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    nextRunAt: integer('next_run_at').notNull(),
    lastRunAt: integer('last_run_at'),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('ai_visibility_schedules_config_idx').on(t.configId),
    index('ai_visibility_schedules_due_idx').on(t.status, t.nextRunAt),
  ],
);

/** Assistant conversation per user, org/project scoped. */
export const aiConversations = sqliteTable(
  'ai_conversations',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    status: text('status', { enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('ai_conversations_org_user_idx').on(t.orgId, t.userId, t.updatedAt),
    index('ai_conversations_org_idx').on(t.orgId),
  ],
);

/** Conversation messages: user prompts, assistant answers, tool results. */
export const aiMessages = sqliteTable(
  'ai_messages',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    conversationId: text('ai_conversation_id')
      .notNull()
      .references(() => aiConversations.id, { onDelete: 'cascade' }),
    role: text('role', { enum: ['user', 'assistant', 'tool'] }).notNull(),
    content: text('content').notNull(),
    toolName: text('tool_name'),
    toolArgs: text('tool_args', { mode: 'json' }),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [index('ai_messages_conversation_idx').on(t.conversationId, t.createdAt)],
);

/** MCP API tokens: only the SHA-256 hash is stored. */
export const mcpApiKeys = sqliteTable(
  'mcp_api_keys',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    tokenHash: text('token_hash').notNull(),
    tokenPreview: text('token_preview').notNull(),
    lastUsedAt: integer('last_used_at'),
    revokedAt: integer('revoked_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('mcp_api_keys_hash_idx').on(t.tokenHash),
    index('mcp_api_keys_org_idx').on(t.orgId),
  ],
);

// --- Phase 8: billing ----------------------------------------------------------------

export const subscriptionPlans = sqliteTable(
  'subscription_plans',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    description: text('description').notNull(),
    priceMonthlyCents: integer('price_monthly_cents').notNull(),
    priceYearlyCents: integer('price_yearly_cents').notNull(),
    currency: text('currency').notNull(),
    provider: text('provider').notNull(),
    providerPriceIds: text('provider_price_ids', { mode: 'json' }).notNull(),
    features: text('features', { mode: 'json' }).notNull(),
    limits: text('limits', { mode: 'json' }).notNull(),
    isActive: integer('is_active', { mode: 'boolean' }).notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [index('subscription_plans_active_idx').on(t.isActive)],
);

export const subscriptions = sqliteTable(
  'subscriptions',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planId: text('plan_id')
      .notNull()
      .references(() => subscriptionPlans.id),
    provider: text('provider').notNull(),
    providerCustomerId: text('provider_customer_id'),
    providerSubscriptionId: text('provider_subscription_id'),
    status: text('status').notNull(),
    billingInterval: text('billing_interval').notNull(),
    currentPeriodStart: integer('current_period_start'),
    currentPeriodEnd: integer('current_period_end'),
    trialStart: integer('trial_start'),
    trialEnd: integer('trial_end'),
    cancelAtPeriodEnd: integer('cancel_at_period_end', { mode: 'boolean' }).notNull(),
    cancelledAt: integer('cancelled_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('subscriptions_org_idx').on(t.orgId, t.status),
    uniqueIndex('subscriptions_provider_sub_idx').on(t.providerSubscriptionId),
  ],
);

export const billingCustomers = sqliteTable(
  'billing_customers',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    providerCustomerId: text('provider_customer_id').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('billing_customers_org_provider_idx').on(t.orgId, t.provider)],
);

export const invoices = sqliteTable(
  'invoices',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    subscriptionId: text('subscription_id').references(() => subscriptions.id, {
      onDelete: 'set null',
    }),
    provider: text('provider').notNull(),
    providerInvoiceId: text('provider_invoice_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull(),
    status: text('status').notNull(),
    invoiceUrl: text('invoice_url'),
    paidAt: integer('paid_at'),
    dueAt: integer('due_at'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('invoices_provider_invoice_idx').on(t.provider, t.providerInvoiceId),
    index('invoices_org_idx').on(t.orgId, t.createdAt),
  ],
);

export const billingEvents = sqliteTable(
  'billing_events',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id').references(() => organizations.id, { onDelete: 'set null' }),
    provider: text('provider').notNull(),
    providerEventId: text('provider_event_id').notNull(),
    eventType: text('event_type').notNull(),
    processingStatus: text('processing_status').notNull(),
    payload: text('payload', { mode: 'json' }).notNull(),
    processedAt: integer('processed_at'),
    errorMessage: text('error_message'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('billing_events_provider_event_idx').on(t.provider, t.providerEventId),
    index('billing_events_status_idx').on(t.processingStatus),
  ],
);

// --- Phase 8: usage metering ---------------------------------------------------------

export const usageCounters = sqliteTable(
  'usage_counters',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    metric: text('metric').notNull(),
    periodStart: integer('period_start').notNull(),
    periodEnd: integer('period_end').notNull(),
    consumed: integer('consumed').notNull(),
    reserved: integer('reserved').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [uniqueIndex('usage_counters_org_metric_period_idx').on(t.orgId, t.metric, t.periodStart)],
);

export const usageReservations = sqliteTable(
  'usage_reservations',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    jobId: text('job_id'),
    metric: text('metric').notNull(),
    quantity: integer('quantity').notNull(),
    status: text('status').notNull(),
    idempotencyKey: text('idempotency_key'),
    createdAt: integer('created_at').notNull(),
    committedAt: integer('committed_at'),
    releasedAt: integer('released_at'),
  },
  (t) => [
    uniqueIndex('usage_reservations_idem_idx').on(t.idempotencyKey),
    index('usage_reservations_org_metric_idx').on(t.orgId, t.metric, t.status),
  ],
);

export const competitorAnalysisConfigs = sqliteTable(
  'competitor_analysis_configs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    targetDomain: text('target_domain').notNull(),
    searchEngine: text('search_engine').notNull().default('google'),
    locationCode: integer('location_code').notNull(),
    locationName: text('location_name').notNull(),
    languageCode: text('language_code').notNull(),
    settings: text('settings', { mode: 'json' }).notNull().default('{}'),
    status: text('status', { enum: ['active', 'paused'] })
      .notNull()
      .default('active'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    index('competitor_configs_org_created_idx').on(t.orgId, t.createdAt),
    index('competitor_configs_project_idx').on(t.projectId),
  ],
);

/**
 * Canonical competitor registry for competitor analysis. Separate from the
 * Phase 3 rank-tracking registry, which has a NOT NULL FK to
 * rank_tracking_configs and different lifecycle semantics.
 */

export const competitorAnalysisRuns = sqliteTable(
  'competitor_analysis_runs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    analysisConfigId: text('analysis_config_id')
      .notNull()
      .references(() => competitorAnalysisConfigs.id, { onDelete: 'cascade' }),
    runType: text('run_type', {
      enum: [
        'discovery',
        'domain_overview',
        'ranked_keywords',
        'keyword_gap',
        'historical',
        'export',
      ],
    }).notNull(),
    targetDomain: text('target_domain').notNull(),
    status: text('status', { enum: ['pending', 'running', 'completed', 'failed'] })
      .notNull()
      .default('pending'),
    parameters: text('parameters', { mode: 'json' }),
    resultSummary: text('result_summary', { mode: 'json' }),
    providerCost: text('provider_cost'),
    currency: text('currency'),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
    errorCode: text('error_code'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('competitor_analysis_runs_config_idx').on(t.analysisConfigId, t.createdAt),
    index('competitor_analysis_runs_org_idx').on(t.orgId, t.createdAt),
  ],
);

/** Persisted keyword comparison rows for a gap analysis run. */

export const competitorDiscoveryResults = sqliteTable(
  'competitor_discovery_results',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    discoveryRunId: text('discovery_run_id')
      .notNull()
      .references(() => competitorDiscoveryRuns.id, { onDelete: 'cascade' }),
    analysisConfigId: text('analysis_config_id')
      .notNull()
      .references(() => competitorAnalysisConfigs.id, { onDelete: 'cascade' }),
    domain: text('domain').notNull(),
    metrics: text('metrics', { mode: 'json' }),
    relevanceStatus: text('relevance_status', {
      enum: ['pending', 'relevant', 'irrelevant', 'ignored'],
    })
      .notNull()
      .default('pending'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('competitor_discovery_results_run_domain_uq').on(t.discoveryRunId, t.domain),
    index('competitor_discovery_results_config_idx').on(t.analysisConfigId),
  ],
);

/**
 * Immutable domain-level metric observations. `sourceType` separates
 * OpenSeoTracker-collected snapshots from provider-supplied history.
 */

export const competitorDiscoveryRuns = sqliteTable(
  'competitor_discovery_runs',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    analysisConfigId: text('analysis_config_id')
      .notNull()
      .references(() => competitorAnalysisConfigs.id, { onDelete: 'cascade' }),
    targetDomain: text('target_domain').notNull(),
    locationCode: integer('location_code').notNull(),
    languageCode: text('language_code').notNull(),
    status: text('status', { enum: ['pending', 'running', 'completed', 'failed'] })
      .notNull()
      .default('pending'),
    provider: text('provider'),
    providerTaskId: text('provider_task_id'),
    resultCount: integer('result_count'),
    providerCost: text('provider_cost'),
    currency: text('currency'),
    startedAt: integer('started_at'),
    completedAt: integer('completed_at'),
    errorCode: text('error_code'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('competitor_discovery_runs_config_idx').on(t.analysisConfigId, t.createdAt),
    index('competitor_discovery_runs_org_idx').on(t.orgId, t.createdAt),
  ],
);

/** Persisted discovery candidates for the review/approval flow. */

export const competitorDomains = sqliteTable(
  'competitor_domains',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    analysisConfigId: text('analysis_config_id')
      .notNull()
      .references(() => competitorAnalysisConfigs.id, { onDelete: 'cascade' }),
    domain: text('domain').notNull(),
    originalDomain: text('original_domain'),
    displayName: text('display_name'),
    competitorType: text('competitor_type', {
      enum: ['direct', 'organic', 'marketplace', 'directory', 'publisher', 'other'],
    })
      .notNull()
      .default('organic'),
    discoverySource: text('discovery_source', { enum: ['manual', 'discovery'] })
      .notNull()
      .default('manual'),
    relevanceStatus: text('relevance_status', {
      enum: ['pending', 'relevant', 'irrelevant', 'ignored'],
    })
      .notNull()
      .default('pending'),
    monitoringStatus: text('monitoring_status', {
      enum: ['monitored', 'paused', 'not_monitored'],
    })
      .notNull()
      .default('not_monitored'),
    firstDiscoveredAt: integer('first_discovered_at').notNull(),
    lastDiscoveredAt: integer('last_discovered_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('competitor_domains_config_domain_uq').on(t.analysisConfigId, t.domain),
    index('competitor_domains_org_idx').on(t.orgId),
    index('competitor_domains_config_monitoring_idx').on(t.analysisConfigId, t.monitoringStatus),
  ],
);

/** One provider discovery execution for a configuration. */

export const competitorDomainSnapshots = sqliteTable(
  'competitor_domain_snapshots',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    analysisConfigId: text('analysis_config_id')
      .notNull()
      .references(() => competitorAnalysisConfigs.id, { onDelete: 'cascade' }),
    competitorDomainId: text('competitor_domain_id').references(() => competitorDomains.id, {
      onDelete: 'set null',
    }),
    domain: text('domain').notNull(),
    locationCode: integer('location_code').notNull(),
    languageCode: text('language_code').notNull(),
    organicKeywordCount: integer('organic_keyword_count'),
    organicEstimatedTraffic: integer('organic_estimated_traffic'),
    organicPositionDistribution: text('organic_position_distribution', { mode: 'json' }),
    paidKeywordCount: integer('paid_keyword_count'),
    paidEstimatedTraffic: integer('paid_estimated_traffic'),
    estimatedPaidTrafficCost: integer('estimated_paid_traffic_cost'),
    sourceType: text('source_type', { enum: ['openseotracker', 'provider_historical'] }).notNull(),
    provider: text('provider'),
    providerObservedAt: integer('provider_observed_at'),
    retrievedAt: integer('retrieved_at').notNull(),
    providerTaskId: text('provider_task_id'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('competitor_domain_snapshots_domain_time_idx').on(
      t.analysisConfigId,
      t.domain,
      t.retrievedAt,
    ),
    index('competitor_domain_snapshots_org_idx').on(t.orgId, t.createdAt),
  ],
);

/**
 * Immutable keyword-level ranking observations for a domain, keyed to the
 * shared keyword entity when one exists.
 */

export const competitorKeywordGaps = sqliteTable(
  'competitor_keyword_gaps',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    analysisRunId: text('analysis_run_id')
      .notNull()
      .references(() => competitorAnalysisRuns.id, { onDelete: 'cascade' }),
    analysisConfigId: text('analysis_config_id')
      .notNull()
      .references(() => competitorAnalysisConfigs.id, { onDelete: 'cascade' }),
    keywordId: text('keyword_id'),
    targetDomain: text('target_domain').notNull(),
    competitorDomain: text('competitor_domain').notNull(),
    keyword: text('keyword').notNull(),
    normalizedKeyword: text('normalized_keyword').notNull(),
    keywordCategory: text('keyword_category', {
      enum: ['shared', 'missing', 'target_unique', 'competitor_unique'],
    }).notNull(),
    targetPosition: integer('target_position'),
    competitorPosition: integer('competitor_position'),
    searchVolume: integer('search_volume'),
    cpc: text('cpc'),
    searchIntent: text('search_intent'),
    positionDifference: integer('position_difference'),
    opportunityScore: integer('opportunity_score'),
    scoreVersion: text('score_version'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('competitor_keyword_gaps_run_idx').on(t.analysisRunId, t.keywordCategory),
    index('competitor_keyword_gaps_config_kw_idx').on(t.analysisConfigId, t.normalizedKeyword),
    index('competitor_keyword_gaps_org_idx').on(t.orgId),
  ],
);

/** Opportunity pipeline entries derived from gap analysis runs. */

export const competitorKeywordSnapshots = sqliteTable(
  'competitor_keyword_snapshots',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    analysisConfigId: text('analysis_config_id')
      .notNull()
      .references(() => competitorAnalysisConfigs.id, { onDelete: 'cascade' }),
    competitorDomainId: text('competitor_domain_id').references(() => competitorDomains.id, {
      onDelete: 'cascade',
    }),
    domain: text('domain').notNull(),
    keywordId: text('keyword_id').references(() => keywordResearches.id, {
      onDelete: 'set null',
    }),
    keyword: text('keyword').notNull(),
    normalizedKeyword: text('normalized_keyword').notNull(),
    locationCode: integer('location_code').notNull(),
    languageCode: text('language_code').notNull(),
    organicPosition: integer('organic_position'),
    rankingUrl: text('ranking_url'),
    searchVolume: integer('search_volume'),
    cpc: text('cpc'),
    competition: text('competition'),
    searchIntent: text('search_intent'),
    estimatedTraffic: integer('estimated_traffic'),
    sourceType: text('source_type', { enum: ['openseotracker', 'provider_historical'] }).notNull(),
    providerObservedAt: integer('provider_observed_at'),
    retrievedAt: integer('retrieved_at').notNull(),
    providerTaskId: text('provider_task_id'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    index('competitor_keyword_snapshots_domain_kw_idx').on(
      t.analysisConfigId,
      t.domain,
      t.normalizedKeyword,
    ),
    index('competitor_keyword_snapshots_org_idx').on(t.orgId, t.createdAt),
    index('competitor_keyword_snapshots_kw_idx').on(t.normalizedKeyword),
  ],
);

/** One competitor-analysis execution (discovery, overview, gap, …). */

export const competitorOpportunities = sqliteTable(
  'competitor_opportunities',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    analysisConfigId: text('analysis_config_id')
      .notNull()
      .references(() => competitorAnalysisConfigs.id, { onDelete: 'cascade' }),
    keywordId: text('keyword_id'),
    keyword: text('keyword').notNull(),
    sourceCompetitorDomainId: text('source_competitor_domain_id').references(
      () => competitorDomains.id,
      { onDelete: 'set null' },
    ),
    opportunityType: text('opportunity_type', {
      enum: [
        'missing_keyword',
        'weak_ranking',
        'competitor_advantage',
        'shared_improvement',
        'high_volume',
        'commercial_intent',
        'long_tail',
      ],
    }).notNull(),
    opportunityScore: integer('opportunity_score'),
    scoreVersion: text('score_version'),
    status: text('status', { enum: ['new', 'reviewed', 'saved', 'dismissed'] })
      .notNull()
      .default('new'),
    priority: integer('priority'),
    notes: text('notes'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (t) => [
    uniqueIndex('competitor_opportunities_config_keyword_type_uq').on(
      t.analysisConfigId,
      t.keyword,
      t.opportunityType,
    ),
    index('competitor_opportunities_config_status_idx').on(t.analysisConfigId, t.status),
    index('competitor_opportunities_org_idx').on(t.orgId),
  ],
);

/** Metadata for competitor-analysis CSV exports (rows live in R2 or D1). */

/** Metadata for competitor-analysis CSV exports (rows live in R2 or D1). */
export const competitorExports = sqliteTable(
  'competitor_exports',
  {
    id: text('id').primaryKey(),
    orgId: text('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    analysisConfigId: text('analysis_config_id')
      .notNull()
      .references(() => competitorAnalysisConfigs.id, { onDelete: 'cascade' }),
    analysisRunId: text('analysis_run_id'),
    exportType: text('export_type', {
      enum: [
        'discovered_competitors',
        'domain_comparison',
        'keyword_gaps',
        'shared_keywords',
        'competitor_keywords',
        'opportunities',
        'historical_metrics',
      ],
    }).notNull(),
    format: text('format', { enum: ['csv'] })
      .notNull()
      .default('csv'),
    status: text('status', { enum: ['pending', 'completed', 'failed'] })
      .notNull()
      .default('pending'),
    storageKey: text('storage_key'),
    fileName: text('file_name'),
    rowCount: integer('row_count'),
    fileSize: integer('file_size'),
    createdAt: integer('created_at').notNull(),
    completedAt: integer('completed_at'),
  },
  (t) => [
    index('competitor_exports_org_created_idx').on(t.orgId, t.createdAt),
    index('competitor_exports_config_idx').on(t.analysisConfigId),
  ],
);

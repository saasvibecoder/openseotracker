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
// Phase 4 — Competitor analysis
// ---------------------------------------------------------------------------

/**
 * Competitor analysis configuration: one target domain + its market and
 * collection limits. Analysis runs, discovered competitors and snapshots all
 * hang off this entity.
 */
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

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

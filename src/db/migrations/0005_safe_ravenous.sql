CREATE TABLE `anchor_text_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`analysis_run_id` text NOT NULL,
	`anchor_text` text NOT NULL,
	`normalized_anchor` text NOT NULL,
	`anchor_category` text,
	`backlinks_count` integer,
	`referring_domains_count` integer,
	`dofollow_count` integer,
	`nofollow_count` integer,
	`observed_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_run_id`) REFERENCES `backlink_analysis_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `anchor_snapshots_dedup_idx` ON `anchor_text_snapshots` (`backlink_config_id`,`analysis_run_id`,`normalized_anchor`);--> statement-breakpoint
CREATE INDEX `anchor_snapshots_config_idx` ON `anchor_text_snapshots` (`backlink_config_id`,`observed_at`);--> statement-breakpoint
CREATE TABLE `backlink_alert_events` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`alert_rule_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`event_type` text NOT NULL,
	`metric` text NOT NULL,
	`previous_value` integer,
	`current_value` integer,
	`dedup_key` text NOT NULL,
	`acknowledged` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`alert_rule_id`) REFERENCES `backlink_alert_rules`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backlink_alert_events_dedup_idx` ON `backlink_alert_events` (`alert_rule_id`,`dedup_key`);--> statement-breakpoint
CREATE INDEX `backlink_alert_events_config_idx` ON `backlink_alert_events` (`backlink_config_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `backlink_alert_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`alert_type` text NOT NULL,
	`threshold` integer DEFAULT 3 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `backlink_alert_rules_config_idx` ON `backlink_alert_rules` (`backlink_config_id`,`enabled`);--> statement-breakpoint
CREATE TABLE `backlink_analysis_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`target_domain` text NOT NULL,
	`run_type` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`provider` text DEFAULT 'dataforseo' NOT NULL,
	`provider_task_id` text,
	`started_at` integer,
	`completed_at` integer,
	`error_code` text,
	`error_message` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `backlink_runs_config_idx` ON `backlink_analysis_runs` (`backlink_config_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `backlink_runs_org_idx` ON `backlink_analysis_runs` (`org_id`);--> statement-breakpoint
CREATE TABLE `backlink_competitor_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`competitor_id` text,
	`domain` text NOT NULL,
	`normalized_domain` text NOT NULL,
	`discovery_source` text DEFAULT 'manual' NOT NULL,
	`classification` text DEFAULT 'monitoring' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`summary` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backlink_competitors_dedup_idx` ON `backlink_competitor_profiles` (`backlink_config_id`,`normalized_domain`);--> statement-breakpoint
CREATE INDEX `backlink_competitors_config_idx` ON `backlink_competitor_profiles` (`backlink_config_id`);--> statement-breakpoint
CREATE TABLE `backlink_configs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`target_domain` text NOT NULL,
	`normalized_domain` text NOT NULL,
	`target_type` text DEFAULT 'domain' NOT NULL,
	`domain_matching_mode` text DEFAULT 'subdomain' NOT NULL,
	`include_subdomains` integer DEFAULT true NOT NULL,
	`include_indirect_links` integer DEFAULT false NOT NULL,
	`backlink_status_type` text DEFAULT 'live' NOT NULL,
	`frequency` text DEFAULT 'weekly' NOT NULL,
	`max_backlinks` integer DEFAULT 100 NOT NULL,
	`max_referring_domains` integer DEFAULT 100 NOT NULL,
	`max_anchors` integer DEFAULT 100 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`next_run_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `backlink_configs_due_idx` ON `backlink_configs` (`status`,`next_run_at`);--> statement-breakpoint
CREATE INDEX `backlink_configs_org_idx` ON `backlink_configs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `backlink_configs_project_idx` ON `backlink_configs` (`project_id`);--> statement-breakpoint
CREATE INDEX `backlink_configs_domain_idx` ON `backlink_configs` (`normalized_domain`);--> statement-breakpoint
CREATE TABLE `backlink_exports` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`export_kind` text NOT NULL,
	`format` text DEFAULT 'csv' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`storage_key` text,
	`file_name` text,
	`row_count` integer,
	`file_size` integer,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `backlink_exports_org_idx` ON `backlink_exports` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `backlink_exports_config_idx` ON `backlink_exports` (`backlink_config_id`);--> statement-breakpoint
CREATE TABLE `backlink_gap_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`analysis_run_id` text NOT NULL,
	`competitor_id` text,
	`competitor_domain` text,
	`referring_domain` text NOT NULL,
	`normalized_referring_domain` text NOT NULL,
	`source_url` text,
	`anchor_text` text,
	`dofollow` integer,
	`target_link_exists` integer DEFAULT false NOT NULL,
	`competitor_link_exists` integer DEFAULT true NOT NULL,
	`referring_domain_rank` integer,
	`backlink_count` integer,
	`spam_score` integer,
	`first_seen` text,
	`last_seen` text,
	`observed_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_run_id`) REFERENCES `backlink_analysis_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backlink_gaps_dedup_idx` ON `backlink_gap_snapshots` (`backlink_config_id`,`analysis_run_id`,`normalized_referring_domain`);--> statement-breakpoint
CREATE INDEX `backlink_gaps_config_idx` ON `backlink_gap_snapshots` (`backlink_config_id`,`observed_at`);--> statement-breakpoint
CREATE TABLE `backlink_opportunities` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`referring_domain` text NOT NULL,
	`normalized_referring_domain` text NOT NULL,
	`source_url` text,
	`competitor_id` text,
	`opportunity_type` text NOT NULL,
	`opportunity_score` integer,
	`score_version` text DEFAULT 'v1' NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`priority` text DEFAULT 'medium' NOT NULL,
	`notes` text,
	`assigned_to` text,
	`discovered_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backlink_opportunities_dedup_idx` ON `backlink_opportunities` (`backlink_config_id`,`normalized_referring_domain`,`opportunity_type`);--> statement-breakpoint
CREATE INDEX `backlink_opportunities_config_idx` ON `backlink_opportunities` (`backlink_config_id`,`status`);--> statement-breakpoint
CREATE INDEX `backlink_opportunities_org_idx` ON `backlink_opportunities` (`org_id`);--> statement-breakpoint
CREATE TABLE `backlink_summary_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`analysis_run_id` text NOT NULL,
	`observed_at` integer NOT NULL,
	`backlinks` integer,
	`referring_domains` integer,
	`referring_main_domains` integer,
	`referring_pages` integer,
	`referring_ips` integer,
	`referring_subnets` integer,
	`dofollow_backlinks` integer,
	`nofollow_backlinks` integer,
	`broken_backlinks` integer,
	`broken_pages` integer,
	`new_backlinks` integer,
	`lost_backlinks` integer,
	`backlink_rank` integer,
	`backlink_spam_score` integer,
	`target_spam_score` integer,
	`additional_metrics` text,
	`provider` text DEFAULT 'dataforseo' NOT NULL,
	`provider_data_date` text,
	`provider_cost` text,
	`currency` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_run_id`) REFERENCES `backlink_analysis_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `backlink_summary_config_idx` ON `backlink_summary_snapshots` (`backlink_config_id`,`observed_at`);--> statement-breakpoint
CREATE INDEX `backlink_summary_org_idx` ON `backlink_summary_snapshots` (`org_id`);--> statement-breakpoint
CREATE TABLE `backlink_tracking_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`frequency` text NOT NULL,
	`next_run_at` integer NOT NULL,
	`last_run_at` integer,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backlink_schedules_config_idx` ON `backlink_tracking_schedules` (`backlink_config_id`);--> statement-breakpoint
CREATE INDEX `backlink_schedules_due_idx` ON `backlink_tracking_schedules` (`status`,`next_run_at`);--> statement-breakpoint
CREATE TABLE `backlinks` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`analysis_run_id` text NOT NULL,
	`dedup_key` text NOT NULL,
	`source_url` text NOT NULL,
	`source_domain` text NOT NULL,
	`target_url` text NOT NULL,
	`anchor_text` text,
	`link_type` text,
	`link_attributes` text,
	`dofollow` integer,
	`backlink_rank` integer,
	`page_from_rank` integer,
	`domain_from_rank` integer,
	`spam_score` integer,
	`semantic_location` text,
	`is_new` integer,
	`is_lost` integer,
	`is_broken` integer,
	`first_seen` text,
	`last_seen` text,
	`provider_data` text,
	`observed_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_run_id`) REFERENCES `backlink_analysis_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backlinks_dedup_idx` ON `backlinks` (`backlink_config_id`,`dedup_key`);--> statement-breakpoint
CREATE INDEX `backlinks_config_source_idx` ON `backlinks` (`backlink_config_id`,`source_domain`);--> statement-breakpoint
CREATE INDEX `backlinks_config_status_idx` ON `backlinks` (`backlink_config_id`,`observed_at`);--> statement-breakpoint
CREATE INDEX `backlinks_org_idx` ON `backlinks` (`org_id`);--> statement-breakpoint
CREATE TABLE `referring_domains` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`analysis_run_id` text NOT NULL,
	`domain` text NOT NULL,
	`normalized_domain` text NOT NULL,
	`domain_rank` integer,
	`backlinks_count` integer,
	`referring_pages_count` integer,
	`dofollow_count` integer,
	`nofollow_count` integer,
	`spam_score` integer,
	`country` text,
	`tld` text,
	`platform_type` text,
	`first_seen` text,
	`last_seen` text,
	`observed_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_run_id`) REFERENCES `backlink_analysis_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `referring_domains_dedup_idx` ON `referring_domains` (`backlink_config_id`,`analysis_run_id`,`normalized_domain`);--> statement-breakpoint
CREATE INDEX `referring_domains_config_idx` ON `referring_domains` (`backlink_config_id`,`domain_rank`);--> statement-breakpoint
CREATE INDEX `referring_domains_org_idx` ON `referring_domains` (`org_id`);
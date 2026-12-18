CREATE TABLE `rank_alert_events` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`alert_rule_id` text NOT NULL,
	`tracked_keyword_id` text NOT NULL,
	`rank_snapshot_id` text NOT NULL,
	`event_type` text NOT NULL,
	`previous_position` integer,
	`current_position` integer,
	`message` text NOT NULL,
	`acknowledged_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`alert_rule_id`) REFERENCES `rank_alert_rules`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracked_keyword_id`) REFERENCES `tracked_keywords`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`rank_snapshot_id`) REFERENCES `rank_snapshots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rank_alert_events_dedup_unique` ON `rank_alert_events` (`alert_rule_id`,`tracked_keyword_id`,`rank_snapshot_id`,`event_type`);--> statement-breakpoint
CREATE INDEX `rank_alert_events_org_created_idx` ON `rank_alert_events` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `rank_alert_events_config_idx` ON `rank_alert_events` (`project_id`);--> statement-breakpoint
CREATE TABLE `rank_alert_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`tracking_config_id` text NOT NULL,
	`tracked_keyword_id` text,
	`alert_type` text NOT NULL,
	`threshold` integer,
	`enabled` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracking_config_id`) REFERENCES `rank_tracking_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracked_keyword_id`) REFERENCES `tracked_keywords`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `rank_alert_rules_config_idx` ON `rank_alert_rules` (`tracking_config_id`,`enabled`);--> statement-breakpoint
CREATE INDEX `rank_alert_rules_org_idx` ON `rank_alert_rules` (`org_id`);--> statement-breakpoint
CREATE TABLE `rank_exports` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`tracking_config_id` text NOT NULL,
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
	FOREIGN KEY (`tracking_config_id`) REFERENCES `rank_tracking_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `rank_exports_org_created_idx` ON `rank_exports` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `rank_exports_config_idx` ON `rank_exports` (`tracking_config_id`);--> statement-breakpoint
CREATE TABLE `rank_serp_items` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`rank_snapshot_id` text NOT NULL,
	`position` integer NOT NULL,
	`result_type` text NOT NULL,
	`title` text,
	`url` text,
	`domain` text,
	`description` text,
	`additional_data` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`rank_snapshot_id`) REFERENCES `rank_snapshots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rank_serp_items_snapshot_position_unique` ON `rank_serp_items` (`rank_snapshot_id`,`position`);--> statement-breakpoint
CREATE INDEX `rank_serp_items_domain_idx` ON `rank_serp_items` (`rank_snapshot_id`,`domain`);--> statement-breakpoint
CREATE TABLE `rank_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`tracking_config_id` text NOT NULL,
	`tracked_keyword_id` text NOT NULL,
	`observed_at` integer NOT NULL,
	`found` integer NOT NULL,
	`position` integer,
	`ranking_url` text,
	`ranking_domain` text,
	`observation_depth` integer NOT NULL,
	`device_type` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`provider` text NOT NULL,
	`provider_task_id` text,
	`provider_cost` text,
	`currency` text,
	`status` text NOT NULL,
	`error_code` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracking_config_id`) REFERENCES `rank_tracking_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracked_keyword_id`) REFERENCES `tracked_keywords`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `rank_snapshots_keyword_observed_idx` ON `rank_snapshots` (`tracked_keyword_id`,`observed_at`);--> statement-breakpoint
CREATE INDEX `rank_snapshots_config_observed_idx` ON `rank_snapshots` (`tracking_config_id`,`observed_at`);--> statement-breakpoint
CREATE INDEX `rank_snapshots_org_idx` ON `rank_snapshots` (`org_id`);--> statement-breakpoint
CREATE TABLE `rank_tracking_configs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`target_domain` text NOT NULL,
	`search_engine` text DEFAULT 'google' NOT NULL,
	`location_code` integer NOT NULL,
	`location_name` text NOT NULL,
	`language_code` text NOT NULL,
	`device_type` text NOT NULL,
	`frequency` text NOT NULL,
	`observation_depth` integer DEFAULT 100 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`next_run_at` integer,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `rank_tracking_configs_org_idx` ON `rank_tracking_configs` (`org_id`);--> statement-breakpoint
CREATE INDEX `rank_tracking_configs_project_idx` ON `rank_tracking_configs` (`project_id`);--> statement-breakpoint
CREATE INDEX `rank_tracking_configs_due_idx` ON `rank_tracking_configs` (`status`,`next_run_at`);--> statement-breakpoint
CREATE TABLE `rank_tracking_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`tracking_config_id` text NOT NULL,
	`next_run_at` integer NOT NULL,
	`last_run_at` integer,
	`frequency` text NOT NULL,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracking_config_id`) REFERENCES `rank_tracking_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rank_tracking_schedules_config_unique` ON `rank_tracking_schedules` (`tracking_config_id`);--> statement-breakpoint
CREATE INDEX `rank_tracking_schedules_due_idx` ON `rank_tracking_schedules` (`status`,`next_run_at`);--> statement-breakpoint
CREATE TABLE `tracked_competitors` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`tracking_config_id` text NOT NULL,
	`domain` text NOT NULL,
	`display_name` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracking_config_id`) REFERENCES `rank_tracking_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tracked_competitors_config_domain_unique` ON `tracked_competitors` (`tracking_config_id`,`domain`);--> statement-breakpoint
CREATE INDEX `tracked_competitors_org_idx` ON `tracked_competitors` (`org_id`);--> statement-breakpoint
CREATE TABLE `tracked_keywords` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`tracking_config_id` text NOT NULL,
	`keyword` text NOT NULL,
	`normalized_keyword` text NOT NULL,
	`source_research_id` text,
	`status` text DEFAULT 'active' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tracking_config_id`) REFERENCES `rank_tracking_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_research_id`) REFERENCES `keyword_researches`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tracked_keywords_config_keyword_unique` ON `tracked_keywords` (`tracking_config_id`,`normalized_keyword`);--> statement-breakpoint
CREATE INDEX `tracked_keywords_config_idx` ON `tracked_keywords` (`tracking_config_id`,`status`);--> statement-breakpoint
CREATE INDEX `tracked_keywords_org_idx` ON `tracked_keywords` (`org_id`);
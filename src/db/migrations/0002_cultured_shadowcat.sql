CREATE TABLE `keyword_metrics_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text,
	`keyword` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`search_volume` integer,
	`cpc` text,
	`cpc_currency` text,
	`competition` text,
	`competition_level` text,
	`search_intent` text,
	`provider` text NOT NULL,
	`observed_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `keyword_metrics_snapshots_org_keyword_idx` ON `keyword_metrics_snapshots` (`org_id`,`keyword`,`observed_at`);--> statement-breakpoint
CREATE INDEX `keyword_metrics_snapshots_project_idx` ON `keyword_metrics_snapshots` (`project_id`);--> statement-breakpoint
CREATE TABLE `keyword_researches` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text,
	`user_id` text NOT NULL,
	`seed_keyword` text NOT NULL,
	`research_type` text NOT NULL,
	`location_code` integer NOT NULL,
	`location_name` text NOT NULL,
	`language_code` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`total_results` integer,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `keyword_researches_org_created_idx` ON `keyword_researches` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `keyword_researches_org_type_idx` ON `keyword_researches` (`org_id`,`research_type`);--> statement-breakpoint
CREATE INDEX `keyword_researches_project_idx` ON `keyword_researches` (`project_id`);--> statement-breakpoint
CREATE TABLE `keyword_results` (
	`id` text PRIMARY KEY NOT NULL,
	`research_id` text NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text,
	`keyword` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`search_volume` integer,
	`cpc` text,
	`cpc_currency` text,
	`competition` text,
	`competition_level` text,
	`search_intent` text,
	`monthly_searches` text,
	`keyword_difficulty` integer,
	`provider` text NOT NULL,
	`provider_updated_at` integer,
	`retrieved_at` integer NOT NULL,
	FOREIGN KEY (`research_id`) REFERENCES `keyword_researches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `keyword_results_research_keyword_unique` ON `keyword_results` (`research_id`,`keyword`);--> statement-breakpoint
CREATE INDEX `keyword_results_org_idx` ON `keyword_results` (`org_id`);--> statement-breakpoint
CREATE INDEX `keyword_results_research_idx` ON `keyword_results` (`research_id`);--> statement-breakpoint
CREATE TABLE `provider_usage_events` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text,
	`user_id` text,
	`provider` text NOT NULL,
	`endpoint` text NOT NULL,
	`request_id` text,
	`operation_type` text NOT NULL,
	`requested_count` integer,
	`returned_count` integer,
	`provider_cost` text,
	`currency` text,
	`duration_ms` integer,
	`status` text NOT NULL,
	`error_code` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `provider_usage_events_org_created_idx` ON `provider_usage_events` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `provider_usage_events_org_endpoint_idx` ON `provider_usage_events` (`org_id`,`endpoint`);--> statement-breakpoint
CREATE INDEX `provider_usage_events_project_idx` ON `provider_usage_events` (`project_id`);--> statement-breakpoint
CREATE TABLE `research_exports` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text,
	`user_id` text NOT NULL,
	`research_id` text NOT NULL,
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
	FOREIGN KEY (`research_id`) REFERENCES `keyword_researches`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `research_exports_org_created_idx` ON `research_exports` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `research_exports_research_idx` ON `research_exports` (`research_id`);--> statement-breakpoint
CREATE TABLE `serp_items` (
	`id` text PRIMARY KEY NOT NULL,
	`serp_snapshot_id` text NOT NULL,
	`position` integer NOT NULL,
	`type` text NOT NULL,
	`title` text,
	`url` text,
	`domain` text,
	`description` text,
	`displayed_url` text,
	`breadcrumb` text,
	`additional_data` text,
	FOREIGN KEY (`serp_snapshot_id`) REFERENCES `serp_snapshots`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `serp_items_snapshot_position_unique` ON `serp_items` (`serp_snapshot_id`,`position`);--> statement-breakpoint
CREATE INDEX `serp_items_snapshot_idx` ON `serp_items` (`serp_snapshot_id`);--> statement-breakpoint
CREATE TABLE `serp_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`research_id` text NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text,
	`keyword` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`device` text NOT NULL,
	`total_results` integer,
	`retrieved_at` integer NOT NULL,
	FOREIGN KEY (`research_id`) REFERENCES `keyword_researches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `serp_snapshots_org_idx` ON `serp_snapshots` (`org_id`);--> statement-breakpoint
CREATE INDEX `serp_snapshots_research_idx` ON `serp_snapshots` (`research_id`);
CREATE TABLE `competitor_analysis_configs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`target_domain` text NOT NULL,
	`search_engine` text DEFAULT 'google' NOT NULL,
	`location_code` integer NOT NULL,
	`location_name` text NOT NULL,
	`language_code` text NOT NULL,
	`settings` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `competitor_configs_org_created_idx` ON `competitor_analysis_configs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `competitor_configs_project_idx` ON `competitor_analysis_configs` (`project_id`);--> statement-breakpoint
CREATE TABLE `competitor_analysis_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text,
	`analysis_config_id` text NOT NULL,
	`run_type` text NOT NULL,
	`target_domain` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`parameters` text,
	`result_summary` text,
	`provider_cost` text,
	`currency` text,
	`started_at` integer,
	`completed_at` integer,
	`error_code` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`analysis_config_id`) REFERENCES `competitor_analysis_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `competitor_analysis_runs_config_idx` ON `competitor_analysis_runs` (`analysis_config_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `competitor_analysis_runs_org_idx` ON `competitor_analysis_runs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `competitor_discovery_results` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`discovery_run_id` text NOT NULL,
	`analysis_config_id` text NOT NULL,
	`domain` text NOT NULL,
	`metrics` text,
	`relevance_status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`discovery_run_id`) REFERENCES `competitor_discovery_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_config_id`) REFERENCES `competitor_analysis_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `competitor_discovery_results_run_domain_uq` ON `competitor_discovery_results` (`discovery_run_id`,`domain`);--> statement-breakpoint
CREATE INDEX `competitor_discovery_results_config_idx` ON `competitor_discovery_results` (`analysis_config_id`);--> statement-breakpoint
CREATE TABLE `competitor_discovery_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`analysis_config_id` text NOT NULL,
	`target_domain` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`provider` text,
	`provider_task_id` text,
	`result_count` integer,
	`provider_cost` text,
	`currency` text,
	`started_at` integer,
	`completed_at` integer,
	`error_code` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_config_id`) REFERENCES `competitor_analysis_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `competitor_discovery_runs_config_idx` ON `competitor_discovery_runs` (`analysis_config_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `competitor_discovery_runs_org_idx` ON `competitor_discovery_runs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `competitor_domain_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`analysis_config_id` text NOT NULL,
	`competitor_domain_id` text,
	`domain` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`organic_keyword_count` integer,
	`organic_estimated_traffic` integer,
	`organic_position_distribution` text,
	`paid_keyword_count` integer,
	`paid_estimated_traffic` integer,
	`estimated_paid_traffic_cost` integer,
	`source_type` text NOT NULL,
	`provider` text,
	`provider_observed_at` integer,
	`retrieved_at` integer NOT NULL,
	`provider_task_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_config_id`) REFERENCES `competitor_analysis_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`competitor_domain_id`) REFERENCES `competitor_domains`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `competitor_domain_snapshots_domain_time_idx` ON `competitor_domain_snapshots` (`analysis_config_id`,`domain`,`retrieved_at`);--> statement-breakpoint
CREATE INDEX `competitor_domain_snapshots_org_idx` ON `competitor_domain_snapshots` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `competitor_domains` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`analysis_config_id` text NOT NULL,
	`domain` text NOT NULL,
	`original_domain` text,
	`display_name` text,
	`competitor_type` text DEFAULT 'organic' NOT NULL,
	`discovery_source` text DEFAULT 'manual' NOT NULL,
	`relevance_status` text DEFAULT 'pending' NOT NULL,
	`monitoring_status` text DEFAULT 'not_monitored' NOT NULL,
	`first_discovered_at` integer NOT NULL,
	`last_discovered_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_config_id`) REFERENCES `competitor_analysis_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `competitor_domains_config_domain_uq` ON `competitor_domains` (`analysis_config_id`,`domain`);--> statement-breakpoint
CREATE INDEX `competitor_domains_org_idx` ON `competitor_domains` (`org_id`);--> statement-breakpoint
CREATE INDEX `competitor_domains_config_monitoring_idx` ON `competitor_domains` (`analysis_config_id`,`monitoring_status`);--> statement-breakpoint
CREATE TABLE `competitor_exports` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`analysis_config_id` text NOT NULL,
	`analysis_run_id` text,
	`export_type` text NOT NULL,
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
	FOREIGN KEY (`analysis_config_id`) REFERENCES `competitor_analysis_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `competitor_exports_org_created_idx` ON `competitor_exports` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `competitor_exports_config_idx` ON `competitor_exports` (`analysis_config_id`);--> statement-breakpoint
CREATE TABLE `competitor_keyword_gaps` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`analysis_run_id` text NOT NULL,
	`analysis_config_id` text NOT NULL,
	`keyword_id` text,
	`target_domain` text NOT NULL,
	`competitor_domain` text NOT NULL,
	`keyword` text NOT NULL,
	`normalized_keyword` text NOT NULL,
	`keyword_category` text NOT NULL,
	`target_position` integer,
	`competitor_position` integer,
	`search_volume` integer,
	`cpc` text,
	`search_intent` text,
	`position_difference` integer,
	`opportunity_score` integer,
	`score_version` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_run_id`) REFERENCES `competitor_analysis_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_config_id`) REFERENCES `competitor_analysis_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `competitor_keyword_gaps_run_idx` ON `competitor_keyword_gaps` (`analysis_run_id`,`keyword_category`);--> statement-breakpoint
CREATE INDEX `competitor_keyword_gaps_config_kw_idx` ON `competitor_keyword_gaps` (`analysis_config_id`,`normalized_keyword`);--> statement-breakpoint
CREATE INDEX `competitor_keyword_gaps_org_idx` ON `competitor_keyword_gaps` (`org_id`);--> statement-breakpoint
CREATE TABLE `competitor_keyword_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`analysis_config_id` text NOT NULL,
	`competitor_domain_id` text,
	`domain` text NOT NULL,
	`keyword_id` text,
	`keyword` text NOT NULL,
	`normalized_keyword` text NOT NULL,
	`location_code` integer NOT NULL,
	`language_code` text NOT NULL,
	`organic_position` integer,
	`ranking_url` text,
	`search_volume` integer,
	`cpc` text,
	`competition` text,
	`search_intent` text,
	`estimated_traffic` integer,
	`source_type` text NOT NULL,
	`provider_observed_at` integer,
	`retrieved_at` integer NOT NULL,
	`provider_task_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_config_id`) REFERENCES `competitor_analysis_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`competitor_domain_id`) REFERENCES `competitor_domains`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`keyword_id`) REFERENCES `keyword_researches`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `competitor_keyword_snapshots_domain_kw_idx` ON `competitor_keyword_snapshots` (`analysis_config_id`,`domain`,`normalized_keyword`);--> statement-breakpoint
CREATE INDEX `competitor_keyword_snapshots_org_idx` ON `competitor_keyword_snapshots` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `competitor_keyword_snapshots_kw_idx` ON `competitor_keyword_snapshots` (`normalized_keyword`);--> statement-breakpoint
CREATE TABLE `competitor_opportunities` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`analysis_config_id` text NOT NULL,
	`keyword_id` text,
	`keyword` text NOT NULL,
	`source_competitor_domain_id` text,
	`opportunity_type` text NOT NULL,
	`opportunity_score` integer,
	`score_version` text,
	`status` text DEFAULT 'new' NOT NULL,
	`priority` integer,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_config_id`) REFERENCES `competitor_analysis_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_competitor_domain_id`) REFERENCES `competitor_domains`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `competitor_opportunities_config_keyword_type_uq` ON `competitor_opportunities` (`analysis_config_id`,`keyword`,`opportunity_type`);--> statement-breakpoint
CREATE INDEX `competitor_opportunities_config_status_idx` ON `competitor_opportunities` (`analysis_config_id`,`status`);--> statement-breakpoint
CREATE INDEX `competitor_opportunities_org_idx` ON `competitor_opportunities` (`org_id`);
CREATE TABLE `backlink_provider_history` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`backlink_config_id` text NOT NULL,
	`analysis_run_id` text NOT NULL,
	`endpoint` text NOT NULL,
	`target_domain` text NOT NULL,
	`observed_date` text NOT NULL,
	`metrics` text NOT NULL,
	`provider` text DEFAULT 'dataforseo' NOT NULL,
	`retrieved_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`backlink_config_id`) REFERENCES `backlink_configs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`analysis_run_id`) REFERENCES `backlink_analysis_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backlink_provider_history_dedup_idx` ON `backlink_provider_history` (`backlink_config_id`,`endpoint`,`observed_date`);--> statement-breakpoint
CREATE INDEX `backlink_provider_history_config_idx` ON `backlink_provider_history` (`backlink_config_id`,`observed_date`);
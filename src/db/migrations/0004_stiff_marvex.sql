CREATE TABLE `site_audit_configs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`name` text NOT NULL,
	`target_url` text NOT NULL,
	`normalized_domain` text NOT NULL,
	`crawl_limit` integer DEFAULT 100 NOT NULL,
	`max_depth` integer DEFAULT 3 NOT NULL,
	`include_subdomains` integer DEFAULT false NOT NULL,
	`respect_robots` integer DEFAULT true NOT NULL,
	`sitemap_url` text,
	`excluded_paths` text DEFAULT '[]' NOT NULL,
	`included_paths` text DEFAULT '[]' NOT NULL,
	`crawl_frequency` text DEFAULT 'manual' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `site_audit_configs_org_idx` ON `site_audit_configs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `site_audit_configs_project_idx` ON `site_audit_configs` (`project_id`);--> statement-breakpoint
CREATE TABLE `site_audit_issues` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`audit_id` text NOT NULL,
	`page_id` text,
	`issue_type` text NOT NULL,
	`category` text NOT NULL,
	`severity` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`evidence` text,
	`recommendation` text,
	`status` text DEFAULT 'open' NOT NULL,
	`fingerprint` text NOT NULL,
	`internal_notes` text,
	`first_detected_at` integer NOT NULL,
	`last_detected_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`audit_id`) REFERENCES `site_audit_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`page_id`) REFERENCES `site_audit_pages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `site_audit_issues_audit_idx` ON `site_audit_issues` (`audit_id`);--> statement-breakpoint
CREATE INDEX `site_audit_issues_fingerprint_idx` ON `site_audit_issues` (`audit_id`,`fingerprint`);--> statement-breakpoint
CREATE UNIQUE INDEX `site_audit_issues_uq` ON `site_audit_issues` (`audit_id`,`fingerprint`);--> statement-breakpoint
CREATE INDEX `site_audit_issues_org_idx` ON `site_audit_issues` (`org_id`);--> statement-breakpoint
CREATE INDEX `site_audit_issues_severity_idx` ON `site_audit_issues` (`audit_id`,`severity`);--> statement-breakpoint
CREATE TABLE `site_audit_links` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`audit_id` text NOT NULL,
	`source_page_id` text NOT NULL,
	`destination_url` text NOT NULL,
	`destination_page_id` text,
	`link_type` text NOT NULL,
	`anchor_text` text,
	`is_follow` integer DEFAULT true NOT NULL,
	`http_status` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`audit_id`) REFERENCES `site_audit_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_page_id`) REFERENCES `site_audit_pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`destination_page_id`) REFERENCES `site_audit_pages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `site_audit_links_audit_idx` ON `site_audit_links` (`audit_id`);--> statement-breakpoint
CREATE INDEX `site_audit_links_source_idx` ON `site_audit_links` (`source_page_id`);--> statement-breakpoint
CREATE INDEX `site_audit_links_dest_idx` ON `site_audit_links` (`audit_id`,`destination_url`);--> statement-breakpoint
CREATE TABLE `site_audit_pages` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`audit_id` text NOT NULL,
	`url` text NOT NULL,
	`normalized_url` text NOT NULL,
	`parent_url` text,
	`canonical_url` text,
	`http_status` integer,
	`content_type` text,
	`title` text,
	`meta_description` text,
	`h1` text,
	`robots_directives` text DEFAULT 'null',
	`word_count` integer,
	`response_time_ms` integer,
	`content_size` integer,
	`crawl_depth` integer,
	`is_indexable` integer,
	`discovered_from` text,
	`crawled_at` integer,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`audit_id`) REFERENCES `site_audit_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `site_audit_pages_audit_idx` ON `site_audit_pages` (`audit_id`);--> statement-breakpoint
CREATE INDEX `site_audit_pages_url_idx` ON `site_audit_pages` (`audit_id`,`normalized_url`);--> statement-breakpoint
CREATE INDEX `site_audit_pages_org_idx` ON `site_audit_pages` (`org_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `site_audit_pages_audit_url_uq` ON `site_audit_pages` (`audit_id`,`normalized_url`);--> statement-breakpoint
CREATE TABLE `site_audit_reports` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`audit_id` text NOT NULL,
	`report_format` text NOT NULL,
	`storage_key` text,
	`file_size` integer,
	`status` text DEFAULT 'pending' NOT NULL,
	`generated_at` integer,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`audit_id`) REFERENCES `site_audit_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `site_audit_reports_audit_idx` ON `site_audit_reports` (`audit_id`);--> statement-breakpoint
CREATE INDEX `site_audit_reports_org_idx` ON `site_audit_reports` (`org_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `site_audit_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`config_id` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`started_at` integer,
	`completed_at` integer,
	`discovered_pages` integer DEFAULT 0 NOT NULL,
	`crawled_pages` integer DEFAULT 0 NOT NULL,
	`failed_pages` integer DEFAULT 0 NOT NULL,
	`total_issues` integer DEFAULT 0 NOT NULL,
	`critical_issues` integer DEFAULT 0 NOT NULL,
	`high_issues` integer DEFAULT 0 NOT NULL,
	`medium_issues` integer DEFAULT 0 NOT NULL,
	`low_issues` integer DEFAULT 0 NOT NULL,
	`duration_ms` integer,
	`error_message` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`config_id`) REFERENCES `site_audit_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `site_audit_runs_org_idx` ON `site_audit_runs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `site_audit_runs_config_idx` ON `site_audit_runs` (`config_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `site_audit_runs_status_idx` ON `site_audit_runs` (`status`);--> statement-breakpoint
CREATE TABLE `site_audit_sitemaps` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`audit_id` text NOT NULL,
	`sitemap_url` text NOT NULL,
	`sitemap_type` text DEFAULT 'unknown' NOT NULL,
	`status` text DEFAULT 'ok' NOT NULL,
	`discovered_urls` integer DEFAULT 0 NOT NULL,
	`valid_urls` integer DEFAULT 0 NOT NULL,
	`error_message` text,
	`retrieved_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`audit_id`) REFERENCES `site_audit_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `site_audit_sitemaps_audit_idx` ON `site_audit_sitemaps` (`audit_id`);--> statement-breakpoint
CREATE INDEX `site_audit_sitemaps_org_idx` ON `site_audit_sitemaps` (`org_id`);
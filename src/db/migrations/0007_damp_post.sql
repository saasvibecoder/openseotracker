CREATE TABLE `ai_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ai_conversations_org_user_idx` ON `ai_conversations` (`org_id`,`user_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `ai_conversations_org_idx` ON `ai_conversations` (`org_id`);--> statement-breakpoint
CREATE TABLE `ai_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`ai_conversation_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`tool_name` text,
	`tool_args` text,
	`tokens_in` integer,
	`tokens_out` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_conversation_id`) REFERENCES `ai_conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ai_messages_conversation_idx` ON `ai_messages` (`ai_conversation_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `ai_provider_configs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`provider` text NOT NULL,
	`label` text NOT NULL,
	`encrypted_api_key` text NOT NULL,
	`key_preview` text NOT NULL,
	`base_url` text,
	`default_model` text,
	`enabled` integer DEFAULT true NOT NULL,
	`last_tested_at` integer,
	`last_test_status` text,
	`last_test_error` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_provider_configs_org_provider_idx` ON `ai_provider_configs` (`org_id`,`provider`,`label`);--> statement-breakpoint
CREATE INDEX `ai_provider_configs_org_idx` ON `ai_provider_configs` (`org_id`);--> statement-breakpoint
CREATE TABLE `ai_visibility_citations` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`ai_visibility_run_id` text NOT NULL,
	`ai_visibility_response_id` text NOT NULL,
	`engine` text NOT NULL,
	`url` text NOT NULL,
	`normalized_domain` text NOT NULL,
	`is_target_domain` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_visibility_run_id`) REFERENCES `ai_visibility_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_visibility_response_id`) REFERENCES `ai_visibility_responses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_visibility_citations_dedup_idx` ON `ai_visibility_citations` (`ai_visibility_response_id`,`url`);--> statement-breakpoint
CREATE INDEX `ai_visibility_citations_run_idx` ON `ai_visibility_citations` (`ai_visibility_run_id`);--> statement-breakpoint
CREATE TABLE `ai_visibility_competitors` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`ai_visibility_config_id` text NOT NULL,
	`name` text NOT NULL,
	`normalized_name` text NOT NULL,
	`domain` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_visibility_config_id`) REFERENCES `ai_visibility_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_visibility_competitors_unique_idx` ON `ai_visibility_competitors` (`ai_visibility_config_id`,`normalized_name`);--> statement-breakpoint
CREATE INDEX `ai_visibility_competitors_config_idx` ON `ai_visibility_competitors` (`ai_visibility_config_id`);--> statement-breakpoint
CREATE TABLE `ai_visibility_configs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`target_brand` text NOT NULL,
	`target_domain` text NOT NULL,
	`normalized_domain` text NOT NULL,
	`engines` text NOT NULL,
	`frequency` text DEFAULT 'weekly' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`next_run_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ai_visibility_configs_due_idx` ON `ai_visibility_configs` (`status`,`next_run_at`);--> statement-breakpoint
CREATE INDEX `ai_visibility_configs_org_idx` ON `ai_visibility_configs` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `ai_visibility_configs_project_idx` ON `ai_visibility_configs` (`project_id`);--> statement-breakpoint
CREATE TABLE `ai_visibility_mentions` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`ai_visibility_run_id` text NOT NULL,
	`ai_visibility_response_id` text NOT NULL,
	`engine` text NOT NULL,
	`mention_type` text NOT NULL,
	`name` text NOT NULL,
	`sentiment` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_visibility_run_id`) REFERENCES `ai_visibility_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_visibility_response_id`) REFERENCES `ai_visibility_responses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_visibility_mentions_dedup_idx` ON `ai_visibility_mentions` (`ai_visibility_response_id`,`mention_type`,`name`);--> statement-breakpoint
CREATE INDEX `ai_visibility_mentions_run_idx` ON `ai_visibility_mentions` (`ai_visibility_run_id`);--> statement-breakpoint
CREATE TABLE `ai_visibility_prompts` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`ai_visibility_config_id` text NOT NULL,
	`prompt` text NOT NULL,
	`normalized_prompt` text NOT NULL,
	`category` text DEFAULT 'informational' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_visibility_config_id`) REFERENCES `ai_visibility_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_visibility_prompts_unique_idx` ON `ai_visibility_prompts` (`ai_visibility_config_id`,`normalized_prompt`);--> statement-breakpoint
CREATE INDEX `ai_visibility_prompts_config_idx` ON `ai_visibility_prompts` (`ai_visibility_config_id`,`status`);--> statement-breakpoint
CREATE TABLE `ai_visibility_responses` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`ai_visibility_run_id` text NOT NULL,
	`ai_visibility_prompt_id` text NOT NULL,
	`engine` text NOT NULL,
	`model` text,
	`response_text` text NOT NULL,
	`tokens_in` integer,
	`tokens_out` integer,
	`latency_ms` integer,
	`status` text NOT NULL,
	`error_code` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_visibility_run_id`) REFERENCES `ai_visibility_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_visibility_prompt_id`) REFERENCES `ai_visibility_prompts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_visibility_responses_dedup_idx` ON `ai_visibility_responses` (`ai_visibility_run_id`,`ai_visibility_prompt_id`,`engine`);--> statement-breakpoint
CREATE INDEX `ai_visibility_responses_run_idx` ON `ai_visibility_responses` (`ai_visibility_run_id`);--> statement-breakpoint
CREATE TABLE `ai_visibility_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text NOT NULL,
	`ai_visibility_config_id` text NOT NULL,
	`run_type` text DEFAULT 'manual' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`prompts_total` integer DEFAULT 0 NOT NULL,
	`responses_total` integer DEFAULT 0 NOT NULL,
	`responses_failed` integer DEFAULT 0 NOT NULL,
	`mentions_total` integer DEFAULT 0 NOT NULL,
	`citations_total` integer DEFAULT 0 NOT NULL,
	`tokens_in` integer DEFAULT 0 NOT NULL,
	`tokens_out` integer DEFAULT 0 NOT NULL,
	`error_message` text,
	`started_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ai_visibility_config_id`) REFERENCES `ai_visibility_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ai_visibility_runs_config_idx` ON `ai_visibility_runs` (`ai_visibility_config_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `ai_visibility_runs_org_idx` ON `ai_visibility_runs` (`org_id`);--> statement-breakpoint
CREATE TABLE `ai_visibility_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`ai_visibility_config_id` text NOT NULL,
	`frequency` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`next_run_at` integer NOT NULL,
	`last_run_at` integer,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`ai_visibility_config_id`) REFERENCES `ai_visibility_configs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_visibility_schedules_config_idx` ON `ai_visibility_schedules` (`ai_visibility_config_id`);--> statement-breakpoint
CREATE INDEX `ai_visibility_schedules_due_idx` ON `ai_visibility_schedules` (`status`,`next_run_at`);--> statement-breakpoint
CREATE TABLE `mcp_api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`project_id` text,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_preview` text NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_api_keys_hash_idx` ON `mcp_api_keys` (`token_hash`);--> statement-breakpoint
CREATE INDEX `mcp_api_keys_org_idx` ON `mcp_api_keys` (`org_id`);
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_email_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text(120) NOT NULL,
	`description` text(500),
	`cron_expression` text(100) NOT NULL,
	`time_zone` text(50) DEFAULT 'UTC' NOT NULL,
	`from_address` text(320) NOT NULL,
	`to_addresses` text NOT NULL,
	`subject` text(500),
	`html_body` text,
	`text_body` text,
	`reply_to_address` text(320),
	`tag` text(100),
	`template_id` text,
	`email_provider_id` text,
	`recipient_profile_id` text,
	`ai_enabled` integer DEFAULT false NOT NULL,
	`ai_provider` text(50),
	`ai_mode` text(16) DEFAULT 'disabled',
	`status` text(20) DEFAULT 'active' NOT NULL,
	`next_run_at` text,
	`last_run_at` text,
	`last_run_status` text(20),
	`last_run_error` text,
	`run_count` integer DEFAULT 0 NOT NULL,
	`max_runs` integer,
	`is_test` integer DEFAULT false NOT NULL,
	`metadata` text DEFAULT '{}',
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`template_id`) REFERENCES `email_templates`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`email_provider_id`) REFERENCES `email_providers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`recipient_profile_id`) REFERENCES `recipient_profiles`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_email_schedules`("id", "organization_id", "name", "description", "cron_expression", "time_zone", "from_address", "to_addresses", "subject", "html_body", "text_body", "reply_to_address", "tag", "template_id", "email_provider_id", "recipient_profile_id", "ai_enabled", "ai_provider", "ai_mode", "status", "next_run_at", "last_run_at", "last_run_status", "last_run_error", "run_count", "max_runs", "is_test", "metadata", "created_at", "updated_at") SELECT "id", "organization_id", "name", "description", "cron_expression", "time_zone", "from_address", "to_addresses", "subject", "html_body", "text_body", "reply_to_address", "tag", "template_id", "email_provider_id", "recipient_profile_id", "ai_enabled", "ai_provider", "ai_mode", "status", "next_run_at", "last_run_at", "last_run_status", "last_run_error", "run_count", "max_runs", "is_test", "metadata", "created_at", "updated_at" FROM `email_schedules`;--> statement-breakpoint
DROP TABLE `email_schedules`;--> statement-breakpoint
ALTER TABLE `__new_email_schedules` RENAME TO `email_schedules`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `email_schedules_org_idx` ON `email_schedules` (`organization_id`);--> statement-breakpoint
CREATE INDEX `email_schedules_status_idx` ON `email_schedules` (`status`);--> statement-breakpoint
CREATE INDEX `email_schedules_next_run_idx` ON `email_schedules` (`next_run_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `email_schedules_org_name_unique` ON `email_schedules` (`organization_id`,`name`);--> statement-breakpoint
ALTER TABLE `email_messages` ADD `schedule_id` text REFERENCES email_schedules(id);
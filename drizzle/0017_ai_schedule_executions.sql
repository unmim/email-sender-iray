CREATE TABLE `email_schedule_executions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`schedule_id` text NOT NULL,
	`occurrence_at` text NOT NULL,
	`status` text(24) NOT NULL,
	`subject` text(500),
	`body` text,
	`ai_provider` text(50),
	`ai_model` text(100),
	`context_fields` text DEFAULT '[]' NOT NULL,
	`error` text,
	`message_id` text,
	`approved_at` text,
	`approved_by_user_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`schedule_id`) REFERENCES `email_schedules`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `email_messages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`approved_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `email_schedule_executions_org_created_idx` ON `email_schedule_executions` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `email_schedule_executions_org_status_idx` ON `email_schedule_executions` (`organization_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `email_schedule_executions_occurrence_unique` ON `email_schedule_executions` (`schedule_id`,`occurrence_at`);--> statement-breakpoint
ALTER TABLE `email_schedules` ADD `ai_context_fields` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `email_schedules` ADD `ai_instruction` text;
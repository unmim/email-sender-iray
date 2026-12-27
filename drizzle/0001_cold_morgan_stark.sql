PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_send_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`email_message_id` text NOT NULL,
	`email_provider_id` text,
	`attempt_number` integer NOT NULL,
	`status` text(16) NOT NULL,
	`provider_message_id` text,
	`error_code` text(100),
	`error_message` text,
	`latency_ms` integer,
	`cost_micros` text DEFAULT '0',
	`created_at` text NOT NULL,
	FOREIGN KEY (`email_message_id`) REFERENCES `email_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`email_provider_id`) REFERENCES `email_providers`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
INSERT INTO `__new_send_attempts`("id", "email_message_id", "email_provider_id", "attempt_number", "status", "provider_message_id", "error_code", "error_message", "latency_ms", "cost_micros", "created_at") SELECT "id", "email_message_id", "email_provider_id", "attempt_number", "status", "provider_message_id", "error_code", "error_message", "latency_ms", "cost_micros", "created_at" FROM `send_attempts`;--> statement-breakpoint
DROP TABLE `send_attempts`;--> statement-breakpoint
ALTER TABLE `__new_send_attempts` RENAME TO `send_attempts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `send_attempts_message_idx` ON `send_attempts` (`email_message_id`);--> statement-breakpoint
CREATE INDEX `send_attempts_provider_created_idx` ON `send_attempts` (`email_provider_id`,`created_at`);
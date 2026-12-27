CREATE TABLE `rate_limits` (
	`key` text(128) NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`key`, `window_start`)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_events_attempt_type_occurred_unique` ON `provider_events` (`send_attempt_id`,`event_type`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `send_attempts_provider_message_idx` ON `send_attempts` (`provider_message_id`,`email_provider_id`);--> statement-breakpoint
CREATE INDEX `subscriptions_customer_idx` ON `subscriptions` (`paddle_customer_id`);--> statement-breakpoint
CREATE INDEX `usage_ledger_period_idx` ON `usage_ledger` (`period_start`);
DROP INDEX `provider_events_attempt_type_occurred_unique`;--> statement-breakpoint
ALTER TABLE `provider_events` ADD `recipient` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `provider_events` ADD `provider_event_id` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `provider_events` ADD `dedupe_key` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `provider_events` ADD `state_applied_at` text;--> statement-breakpoint
ALTER TABLE `provider_events` ADD `fanout_sent_at` text;--> statement-breakpoint
UPDATE `provider_events` SET `dedupe_key` = 'legacy:' || `id` WHERE `dedupe_key` = '';--> statement-breakpoint
UPDATE `provider_events` SET `state_applied_at` = COALESCE(`created_at`, `occurred_at`), `fanout_sent_at` = COALESCE(`created_at`, `occurred_at`) WHERE `state_applied_at` IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `provider_events_dedupe_key_unique` ON `provider_events` (`dedupe_key`);

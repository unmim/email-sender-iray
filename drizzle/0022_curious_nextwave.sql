ALTER TABLE `paddle_events` ADD `action` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `paddle_event_occurred_at` text;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `paddle_event_epoch_ms` integer;--> statement-breakpoint
ALTER TABLE `subscriptions` ADD `paddle_event_id` text;
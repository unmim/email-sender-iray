ALTER TABLE `ai_settings` ADD `model` text(100);--> statement-breakpoint
ALTER TABLE `ai_settings` ADD `fallback_models` text DEFAULT '[]' NOT NULL;
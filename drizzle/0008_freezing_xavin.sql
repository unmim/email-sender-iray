CREATE TABLE `ai_provider_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`provider` text(50) NOT NULL,
	`encrypted_api_key` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_provider_keys_organization_id_provider_unique` ON `ai_provider_keys` (`organization_id`,`provider`);--> statement-breakpoint
CREATE TABLE `ai_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`mode` text(16) DEFAULT 'disabled' NOT NULL,
	`provider` text(50) DEFAULT 'builtin' NOT NULL,
	`allowed_profile_ids` text DEFAULT '[]' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_settings_organization_id_unique` ON `ai_settings` (`organization_id`);--> statement-breakpoint
CREATE TABLE `recipient_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text(120) NOT NULL,
	`purpose` text(500),
	`preferences` text(2000),
	`tone` text(300),
	`instructions` text(2000),
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `recipient_profiles_org_idx` ON `recipient_profiles` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `recipient_profiles_organization_id_name_unique` ON `recipient_profiles` (`organization_id`,`name`);
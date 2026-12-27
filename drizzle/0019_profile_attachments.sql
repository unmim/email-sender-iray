CREATE TABLE `profile_attachments` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`profile_id` text NOT NULL,
	`file_name` text(120) NOT NULL,
	`mime_type` text(60) NOT NULL,
	`byte_size` integer NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`storage_key` text(300) NOT NULL,
	`allowed_providers` text DEFAULT '[]' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`profile_id`) REFERENCES `recipient_profiles`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `profile_attachments_org_idx` ON `profile_attachments` (`organization_id`);--> statement-breakpoint
CREATE INDEX `profile_attachments_profile_idx` ON `profile_attachments` (`profile_id`);
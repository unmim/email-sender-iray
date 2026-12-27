PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_organization_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`email` text(320) NOT NULL,
	`role` text(32) DEFAULT 'member' NOT NULL,
	`token_hash` text NOT NULL,
	`invited_by_user_id` text,
	`expires_at` text NOT NULL,
	`accepted_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_organization_invites`("id", "organization_id", "email", "role", "token_hash", "invited_by_user_id", "expires_at", "accepted_at", "created_at") SELECT "id", "organization_id", "email", "role", lower(hex(randomblob(32))), "invited_by_user_id", "expires_at", "accepted_at", "created_at" FROM `organization_invites`;--> statement-breakpoint
DROP TABLE `organization_invites`;--> statement-breakpoint
ALTER TABLE `__new_organization_invites` RENAME TO `organization_invites`;--> statement-breakpoint
CREATE UNIQUE INDEX `organization_invites_token_hash_unique` ON `organization_invites` (`token_hash`);--> statement-breakpoint
CREATE INDEX `organization_invites_org_idx` ON `organization_invites` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `organization_invites_organization_id_email_unique` ON `organization_invites` (`organization_id`,`email`);--> statement-breakpoint
PRAGMA foreign_keys=ON;

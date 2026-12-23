CREATE TABLE `data_contribution_consents` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`consent_version` text(16) DEFAULT 'v1' NOT NULL,
	`consented_at` text,
	`revoked_at` text,
	`consented_by_user_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`consented_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `data_contribution_consents_organization_id_unique` ON `data_contribution_consents` (`organization_id`);
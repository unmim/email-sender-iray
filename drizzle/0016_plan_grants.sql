CREATE TABLE `plan_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`granted_by_user_id` text,
	`revoked_by_user_id` text,
	`reason` text(500),
	`starts_at` text NOT NULL,
	`ends_at` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`granted_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`revoked_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plan_grants_active_org_idx` ON `plan_grants` (`organization_id`) WHERE "plan_grants"."revoked_at" IS NULL;--> statement-breakpoint
CREATE INDEX `plan_grants_org_created_idx` ON `plan_grants` (`organization_id`,`created_at`);
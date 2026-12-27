CREATE TABLE `admin_password_resets` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` text NOT NULL,
	`used_at` text,
	`revoked_at` text,
	`issued_by_user_id` text,
	`reason` text(500),
	`created_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`issued_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `admin_password_resets_token_hash_idx` ON `admin_password_resets` (`token_hash`);--> statement-breakpoint
CREATE INDEX `admin_password_resets_user_created_idx` ON `admin_password_resets` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `platform_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`actor_type` text(16) NOT NULL,
	`actor_user_id` text,
	`action` text(100) NOT NULL,
	`target_type` text(50),
	`target_id` text,
	`metadata` text DEFAULT '{}',
	`ip_address` text,
	`user_agent` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `platform_audit_logs_action_created_idx` ON `platform_audit_logs` (`action`,`created_at`);
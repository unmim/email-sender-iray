CREATE TABLE `account` (
	`id` text PRIMARY KEY NOT NULL,
	`issuer` text NOT NULL,
	`account_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`user_id` text NOT NULL,
	`access_token` text,
	`refresh_token` text,
	`id_token` text,
	`access_token_expires_at` text,
	`refresh_token_expires_at` text,
	`scope` text,
	`password` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `account_issuer_accountId_uidx` ON `account` (`issuer`,`account_id`);--> statement-breakpoint
CREATE INDEX `account_userId_idx` ON `account` (`user_id`);--> statement-breakpoint
CREATE TABLE `api_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text(255) NOT NULL,
	`environment` text(16) DEFAULT 'live' NOT NULL,
	`key_prefix` text(16) NOT NULL,
	`key_hash` text NOT NULL,
	`scopes` text DEFAULT '["send"]' NOT NULL,
	`last_used_at` text,
	`revoked_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_keys_key_hash_unique` ON `api_keys` (`key_hash`);--> statement-breakpoint
CREATE INDEX `api_keys_org_idx` ON `api_keys` (`organization_id`);--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`actor_type` text(16) NOT NULL,
	`actor_user_id` text,
	`actor_api_key_id` text,
	`action` text(100) NOT NULL,
	`target_type` text(50),
	`target_id` text,
	`metadata` text DEFAULT '{}',
	`ip_address` text,
	`user_agent` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`actor_api_key_id`) REFERENCES `api_keys`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `audit_logs_org_created_idx` ON `audit_logs` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_target_idx` ON `audit_logs` (`target_type`,`target_id`);--> statement-breakpoint
CREATE INDEX `audit_logs_org_action_idx` ON `audit_logs` (`organization_id`,`action`,`created_at`);--> statement-breakpoint
CREATE TABLE `domain_provider_verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`sending_domain_id` text NOT NULL,
	`email_provider_id` text NOT NULL,
	`status` text(16) DEFAULT 'pending' NOT NULL,
	`dns_records` text DEFAULT '[]',
	`last_checked_at` text,
	`verified_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`sending_domain_id`) REFERENCES `sending_domains`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`email_provider_id`) REFERENCES `email_providers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `domain_provider_verifications_domain_idx` ON `domain_provider_verifications` (`sending_domain_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `domain_provider_verifications_sending_domain_id_email_provider_id_unique` ON `domain_provider_verifications` (`sending_domain_id`,`email_provider_id`);--> statement-breakpoint
CREATE TABLE `email_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`api_key_id` text,
	`idempotency_key` text(255),
	`from_address` text(320) NOT NULL,
	`reply_to_address` text(320),
	`to_addresses` text NOT NULL,
	`subject` text,
	`html_body` text,
	`text_body` text,
	`tag` text(100),
	`status` text(24) DEFAULT 'queued' NOT NULL,
	`scheduled_at` text,
	`is_test` integer DEFAULT false NOT NULL,
	`final_provider_id` text,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`total_cost_micros` text DEFAULT '0' NOT NULL,
	`metadata` text DEFAULT '{}',
	`created_at` text NOT NULL,
	`completed_at` text,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`api_key_id`) REFERENCES `api_keys`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`final_provider_id`) REFERENCES `email_providers`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `email_messages_org_created_idx` ON `email_messages` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `email_messages_scheduled_idx` ON `email_messages` (`status`,`scheduled_at`);--> statement-breakpoint
CREATE INDEX `email_messages_org_status_idx` ON `email_messages` (`organization_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `email_messages_organization_id_idempotency_key_unique` ON `email_messages` (`organization_id`,`idempotency_key`);--> statement-breakpoint
CREATE TABLE `email_providers` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`provider_id` text NOT NULL,
	`display_name` text(255) NOT NULL,
	`encrypted_credentials` text NOT NULL,
	`encrypted_webhook_secret` text,
	`encryption_key_version` integer DEFAULT 1 NOT NULL,
	`is_enabled` integer DEFAULT true NOT NULL,
	`priority` integer DEFAULT 100 NOT NULL,
	`cost_per_email_micros` text DEFAULT '0',
	`daily_limit` integer,
	`monthly_limit` integer,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`provider_id`) REFERENCES `provider_catalog`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `email_providers_org_idx` ON `email_providers` (`organization_id`);--> statement-breakpoint
CREATE TABLE `organization_invites` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`email` text(320) NOT NULL,
	`role` text(32) DEFAULT 'member' NOT NULL,
	`token` text NOT NULL,
	`invited_by_user_id` text,
	`expires_at` text NOT NULL,
	`accepted_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`invited_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_invites_token_unique` ON `organization_invites` (`token`);--> statement-breakpoint
CREATE INDEX `organization_invites_org_idx` ON `organization_invites` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `organization_invites_organization_id_email_unique` ON `organization_invites` (`organization_id`,`email`);--> statement-breakpoint
CREATE TABLE `organization_members` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`role` text(32) DEFAULT 'member' NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_members_organization_id_user_id_unique` ON `organization_members` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text(255) NOT NULL,
	`slug` text(255) NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organizations_slug_unique` ON `organizations` (`slug`);--> statement-breakpoint
CREATE TABLE `paddle_events` (
	`id` text PRIMARY KEY NOT NULL,
	`paddle_event_id` text NOT NULL,
	`event_type` text NOT NULL,
	`organization_id` text,
	`occurred_at` text NOT NULL,
	`raw_payload` text NOT NULL,
	`status` text(16) DEFAULT 'received' NOT NULL,
	`processing_error` text,
	`received_at` text NOT NULL,
	`processed_at` text,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `paddle_events_paddle_event_id_unique` ON `paddle_events` (`paddle_event_id`);--> statement-breakpoint
CREATE INDEX `paddle_events_org_idx` ON `paddle_events` (`organization_id`);--> statement-breakpoint
CREATE INDEX `paddle_events_type_idx` ON `paddle_events` (`event_type`);--> statement-breakpoint
CREATE TABLE `plans` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text(50) NOT NULL,
	`name` text(255) NOT NULL,
	`price_micros` text DEFAULT '0' NOT NULL,
	`included_volume` integer DEFAULT 1000 NOT NULL,
	`overage_price_per_email_micros` text DEFAULT '0',
	`features` text DEFAULT '{}',
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `plans_slug_unique` ON `plans` (`slug`);--> statement-breakpoint
CREATE TABLE `provider_catalog` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text(50) NOT NULL,
	`display_name` text(255) NOT NULL,
	`icon_url` text,
	`base_cost_per_email_micros` text DEFAULT '0',
	`capabilities` text DEFAULT '{}',
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_catalog_slug_unique` ON `provider_catalog` (`slug`);--> statement-breakpoint
CREATE TABLE `provider_events` (
	`id` text PRIMARY KEY NOT NULL,
	`email_message_id` text NOT NULL,
	`send_attempt_id` text,
	`event_type` text(16) NOT NULL,
	`raw_payload` text,
	`occurred_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`email_message_id`) REFERENCES `email_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`send_attempt_id`) REFERENCES `send_attempts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `provider_events_message_idx` ON `provider_events` (`email_message_id`);--> statement-breakpoint
CREATE TABLE `provider_health` (
	`id` text PRIMARY KEY NOT NULL,
	`email_provider_id` text NOT NULL,
	`status` text(16) DEFAULT 'healthy' NOT NULL,
	`consecutive_failures` integer DEFAULT 0 NOT NULL,
	`last_failure_at` text,
	`last_success_at` text,
	`circuit_open_until` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`email_provider_id`) REFERENCES `email_providers`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `provider_health_email_provider_id_unique` ON `provider_health` (`email_provider_id`);--> statement-breakpoint
CREATE TABLE `routing_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text(255) NOT NULL,
	`match_type` text(16) DEFAULT 'all' NOT NULL,
	`match_value` text,
	`provider_order` text DEFAULT '[]' NOT NULL,
	`priority` integer DEFAULT 100 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `routing_rules_org_idx` ON `routing_rules` (`organization_id`);--> statement-breakpoint
CREATE TABLE `send_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`email_message_id` text NOT NULL,
	`email_provider_id` text NOT NULL,
	`attempt_number` integer NOT NULL,
	`status` text(16) NOT NULL,
	`provider_message_id` text,
	`error_code` text(100),
	`error_message` text,
	`latency_ms` integer,
	`cost_micros` text DEFAULT '0',
	`created_at` text NOT NULL,
	FOREIGN KEY (`email_message_id`) REFERENCES `email_messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`email_provider_id`) REFERENCES `email_providers`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX `send_attempts_message_idx` ON `send_attempts` (`email_message_id`);--> statement-breakpoint
CREATE INDEX `send_attempts_provider_created_idx` ON `send_attempts` (`email_provider_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `sending_domains` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`domain` text(255) NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sending_domains_org_idx` ON `sending_domains` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sending_domains_organization_id_domain_unique` ON `sending_domains` (`organization_id`,`domain`);--> statement-breakpoint
CREATE TABLE `session` (
	`id` text PRIMARY KEY NOT NULL,
	`expires_at` text NOT NULL,
	`token` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`user_id` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);--> statement-breakpoint
CREATE INDEX `session_userId_idx` ON `session` (`user_id`);--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`paddle_subscription_id` text NOT NULL,
	`paddle_customer_id` text NOT NULL,
	`plan_id` text NOT NULL,
	`included_volume` integer DEFAULT 1000 NOT NULL,
	`status` text(16) DEFAULT 'active' NOT NULL,
	`current_period_start` text,
	`current_period_end` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_organization_id_unique` ON `subscriptions` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_paddle_subscription_id_unique` ON `subscriptions` (`paddle_subscription_id`);--> statement-breakpoint
CREATE TABLE `suppressions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`email_address` text(320) NOT NULL,
	`reason` text(16) NOT NULL,
	`source_provider_id` text,
	`source_event_id` text,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_provider_id`) REFERENCES `email_providers`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`source_event_id`) REFERENCES `provider_events`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `suppressions_org_idx` ON `suppressions` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `suppressions_organization_id_email_address_unique` ON `suppressions` (`organization_id`,`email_address`);--> statement-breakpoint
CREATE TABLE `usage_ledger` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`emails_sent` integer DEFAULT 0 NOT NULL,
	`total_cost_micros` text DEFAULT '0' NOT NULL,
	`plan_included_volume` integer DEFAULT 0 NOT NULL,
	`overage_count` integer DEFAULT 0 NOT NULL,
	`overage_charged_at` text,
	`paddle_transaction_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `usage_ledger_organization_id_period_start_unique` ON `usage_ledger` (`organization_id`,`period_start`);--> statement-breakpoint
CREATE TABLE `user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`email_verified` integer DEFAULT false NOT NULL,
	`image` text,
	`role` text DEFAULT 'user' NOT NULL,
	`banned` integer DEFAULT false NOT NULL,
	`ban_reason` text,
	`ban_expires` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE TABLE `verification` (
	`id` text PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`value` text NOT NULL,
	`expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `verification_identifier_idx` ON `verification` (`identifier`);--> statement-breakpoint
CREATE TABLE `webhook_endpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`url` text NOT NULL,
	`secret` text NOT NULL,
	`subscribed_events` text DEFAULT '[]' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `webhook_endpoints_org_idx` ON `webhook_endpoints` (`organization_id`);
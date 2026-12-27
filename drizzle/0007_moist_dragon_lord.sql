CREATE TABLE `email_templates` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text(120) NOT NULL,
	`subject` text(500),
	`html_body` text NOT NULL,
	`text_body` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_templates_organization_id_name_unique` ON `email_templates` (`organization_id`,`name`);--> statement-breakpoint
CREATE INDEX `email_templates_org_idx` ON `email_templates` (`organization_id`);

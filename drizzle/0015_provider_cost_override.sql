ALTER TABLE `email_providers` ADD `cost_override_micros` text;--> statement-breakpoint
UPDATE `email_providers` SET `cost_override_micros` = `cost_per_email_micros` WHERE `cost_per_email_micros` IS NOT NULL AND `cost_per_email_micros` <> '' AND `cost_per_email_micros` <> '0' AND `cost_per_email_micros` NOT GLOB '*[^0-9]*';

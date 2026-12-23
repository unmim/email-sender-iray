ALTER TABLE `email_messages` ADD `email_provider_id` text REFERENCES email_providers(id) ON DELETE set null;

PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_rate_limits` (
	`key` text(128) NOT NULL,
	`window_start` integer NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`key`, `window_start`)
);
--> statement-breakpoint
INSERT INTO `__new_rate_limits`("key", "window_start", "count", "expires_at", "updated_at") SELECT "key", "window_start", "count", CASE
		WHEN "key" LIKE 'ai-interval:%' THEN ("window_start" * 5) + 5
		WHEN "key" LIKE 'ai-daily:%' OR "key" = 'ai-global-daily' THEN ("window_start" * 86400) + 86400
		ELSE ("window_start" * 60) + 60
	END, "updated_at" FROM `rate_limits`;--> statement-breakpoint
DROP TABLE `rate_limits`;--> statement-breakpoint
ALTER TABLE `__new_rate_limits` RENAME TO `rate_limits`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
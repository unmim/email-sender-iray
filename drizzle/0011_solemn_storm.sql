PRAGMA foreign_keys=OFF;--> statement-breakpoint
UPDATE "plans" SET "price_micros" = '19000000' WHERE "slug" = 'starter';--> statement-breakpoint
UPDATE "plans" SET "price_micros" = '69000000' WHERE "slug" = 'pro';--> statement-breakpoint
UPDATE "plans" SET "features" = json_set(
  "features",
  '$.maxPendingScheduledEmails', 10,
  '$.maxScheduleHorizonDays', 14,
  '$.maxActiveRecurringSchedules', 1,
  '$.minRecurringIntervalMinutes', 1440
) WHERE "slug" = 'free';--> statement-breakpoint
UPDATE "plans" SET "features" = json_set(
  "features",
  '$.maxPendingScheduledEmails', 100,
  '$.maxScheduleHorizonDays', 60,
  '$.maxActiveRecurringSchedules', 5,
  '$.minRecurringIntervalMinutes', 60
) WHERE "slug" = 'starter';--> statement-breakpoint
UPDATE "plans" SET "features" = json_set(
  "features",
  '$.maxPendingScheduledEmails', 1000,
  '$.maxScheduleHorizonDays', 180,
  '$.maxActiveRecurringSchedules', 25,
  '$.minRecurringIntervalMinutes', 15
) WHERE "slug" = 'pro';--> statement-breakpoint
UPDATE "plans" SET "features" = json_set(
  "features",
  '$.maxPendingScheduledEmails', 5000,
  '$.maxScheduleHorizonDays', 365,
  '$.maxActiveRecurringSchedules', 100,
  '$.minRecurringIntervalMinutes', 5
) WHERE "slug" = 'enterprise';--> statement-breakpoint
PRAGMA foreign_keys=ON;
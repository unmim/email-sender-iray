import { env } from "cloudflare:workers";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";

interface MigrationFile {
  name: string;
  queries: string[];
}

interface ColumnRow {
  name: string;
  notnull: number;
  dflt_value: string | null;
}

interface IndexRow {
  name: string;
  unique: number;
}

interface ProviderEventRow {
  id: string;
  recipient: string;
  provider_event_id: string;
  dedupe_key: string;
  state_applied_at: string | null;
  fanout_sent_at: string | null;
  send_attempt_id: string | null;
}

const PROBE = "provider_events_probe";
const NOW = "2026-11-26T10:00:00.000Z";
const OCCURRED_AT = "2026-09-18T10:30:00.000Z";

let migration0022: MigrationFile;
let migration0023: MigrationFile;

function testEnv(): Record<string, unknown> {
  return env as unknown as Record<string, unknown>;
}

function readMigrations(): MigrationFile[] {
  const raw = testEnv().TEST_MIGRATIONS;
  if (typeof raw !== "string") {
    throw new Error("TEST_MIGRATIONS binding is missing");
  }
  return JSON.parse(raw) as MigrationFile[];
}

/**
 * Rewrites a migration statement so it applies to the probe table instead of
 * the live one. The statements name the table and both indexes with the
 * `provider_events` prefix, so one replacement covers all of them.
 */
function forProbe(statement: string): string {
  return statement.replaceAll("provider_events", PROBE);
}

async function applyMigration(migration: MigrationFile): Promise<void> {
  for (const query of migration.queries) {
    await env.DB.exec(forProbe(query));
  }
}

/**
 * Rebuilds the `provider_events` table exactly as it was before `0023`:
 * no recipient, no provider event id, no dedupe key, no processing markers,
 * and the old `(send_attempt_id, event_type, occurred_at)` unique index.
 */
async function createPre0023Table(): Promise<void> {
  await env.DB.exec(`DROP TABLE IF EXISTS \`${PROBE}\``);
  await env.DB.exec(
    `CREATE TABLE \`${PROBE}\` ( \`id\` text PRIMARY KEY NOT NULL, \`email_message_id\` text NOT NULL REFERENCES \`email_messages\`(\`id\`) ON DELETE cascade, \`send_attempt_id\` text REFERENCES \`send_attempts\`(\`id\`) ON DELETE set null, \`event_type\` text(16) NOT NULL, \`raw_payload\` text, \`occurred_at\` text NOT NULL, \`created_at\` text NOT NULL )`,
  );
  await env.DB.exec(`CREATE INDEX \`${PROBE}_message_idx\` ON \`${PROBE}\` (\`email_message_id\`)`);
  await env.DB.exec(
    `CREATE UNIQUE INDEX \`${PROBE}_attempt_type_occurred_unique\` ON \`${PROBE}\` (\`send_attempt_id\`, \`event_type\`, \`occurred_at\`)`,
  );
}

async function seedMessage(): Promise<string> {
  const organizationId = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  )
    .bind(
      organizationId,
      "Migration Probe Org",
      `migration-probe-${organizationId.slice(0, 8)}`,
      NOW,
      NOW,
    )
    .run();

  const messageId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO email_messages
       (id, organization_id, from_address, to_addresses, subject, status, total_cost_micros, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      messageId,
      organizationId,
      "onboarding@example.com",
      '["delivered@example.com"]',
      "hello world",
      "pending_reconciliation",
      "400",
      NOW,
    )
    .run();

  return messageId;
}

async function seedAttempt(messageId: string): Promise<string> {
  const attemptId = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO send_attempts
       (id, email_message_id, attempt_number, status, provider_message_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(attemptId, messageId, 1, "timeout", "56761188-7520-42d8-8898-ff6fc54ce618", NOW)
    .run();

  return attemptId;
}

async function indexNames(): Promise<string[]> {
  const result = await env.DB.prepare(`PRAGMA index_list(\`${PROBE}\`)`).all<IndexRow>();
  return (result.results as unknown as IndexRow[]).map((row) => row.name);
}

async function columnsOf(table: string): Promise<ColumnRow[]> {
  const result = await env.DB.prepare(`PRAGMA table_info(\`${table}\`)`).all<ColumnRow>();
  return result.results as unknown as ColumnRow[];
}

describe("Provider event migrations (real D1)", () => {
  beforeAll(() => {
    const migrations = readMigrations();
    migration0022 = migrations.find((file) => file.name.startsWith("0022_"))!;
    migration0023 = migrations.find((file) => file.name.startsWith("0023_"))!;
  });

  beforeEach(async () => {
    await env.DB.exec(`DROP TABLE IF EXISTS \`${PROBE}\``);
    await env.DB.exec("DELETE FROM send_attempts");
    await env.DB.exec("DELETE FROM email_messages");
    await env.DB.exec("DELETE FROM organizations");
  });

  describe("0022 — the Paddle watermark columns", () => {
    it("adds the recorded action and the three subscription watermarks as nullable columns", async () => {
      const paddleEvents = await columnsOf("paddle_events");
      const subscriptions = await columnsOf("subscriptions");

      const action = paddleEvents.find((column) => column.name === "action");
      expect(action).toBeDefined();
      expect(action!.notnull).toBe(0);

      for (const name of ["paddle_event_occurred_at", "paddle_event_epoch_ms", "paddle_event_id"]) {
        const column = subscriptions.find((entry) => entry.name === name);
        expect(column).toBeDefined();
        expect(column!.notnull).toBe(0);
      }
    });

    it("leaves an existing subscription without a watermark, which means no event was applied yet", async () => {
      const organizationId = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO organizations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
      )
        .bind(
          organizationId,
          "Paddle Watermark Org",
          `paddle-watermark-${organizationId.slice(0, 8)}`,
          NOW,
          NOW,
        )
        .run();

      const planId = crypto.randomUUID();
      await env.DB.prepare(
        "INSERT INTO plans (id, slug, name, price_micros, included_volume, features, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      )
        .bind(
          planId,
          `migration-probe-plan-${planId.slice(0, 8)}`,
          "Migration Probe Plan",
          "0",
          1000,
          "{}",
          1,
          NOW,
        )
        .run();

      const subscriptionId = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO subscriptions
           (id, organization_id, paddle_subscription_id, paddle_customer_id, plan_id,
            included_volume, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          subscriptionId,
          organizationId,
          `sub_${subscriptionId.slice(0, 8)}`,
          "cus_test",
          planId,
          1000,
          "active",
          NOW,
          NOW,
        )
        .run();

      const row = await env.DB.prepare(
        "SELECT paddle_event_occurred_at, paddle_event_epoch_ms, paddle_event_id FROM subscriptions WHERE id = ?",
      )
        .bind(subscriptionId)
        .first<{
          paddle_event_occurred_at: string | null;
          paddle_event_epoch_ms: number | null;
          paddle_event_id: string | null;
        }>();

      expect(row!.paddle_event_occurred_at).toBeNull();
      expect(row!.paddle_event_epoch_ms).toBeNull();
      expect(row!.paddle_event_id).toBeNull();
    });
  });

  describe("0023 — the provider-event dedupe columns", () => {
    it("backfills every pre-migration row with a unique dedupe key and both processing markers", async () => {
      const messageId = await seedMessage();
      const attemptId = await seedAttempt(messageId);
      await createPre0023Table();

      const firstId = crypto.randomUUID();
      const secondId = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO \`${PROBE}\`
           (id, email_message_id, send_attempt_id, event_type, raw_payload, occurred_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(firstId, messageId, attemptId, "delivered", "{}", OCCURRED_AT, NOW)
        .run();
      await env.DB.prepare(
        `INSERT INTO \`${PROBE}\`
           (id, email_message_id, send_attempt_id, event_type, raw_payload, occurred_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(secondId, messageId, null, "bounced", "{}", OCCURRED_AT, NOW)
        .run();

      await applyMigration(migration0023);

      const rows = await env.DB.prepare(
        `SELECT id, recipient, provider_event_id, dedupe_key, state_applied_at, fanout_sent_at, send_attempt_id
         FROM \`${PROBE}\` ORDER BY id`,
      ).all<ProviderEventRow>();
      const migrated = rows.results as unknown as ProviderEventRow[];

      expect(migrated).toHaveLength(2);
      for (const row of migrated) {
        expect(row.dedupe_key).toBe(`legacy:${row.id}`);
        expect(row.recipient).toBe("");
        expect(row.provider_event_id).toBe("");
        expect(row.state_applied_at).toBe(NOW);
        expect(row.fanout_sent_at).toBe(NOW);
      }
      expect(new Set(migrated.map((row) => row.dedupe_key)).size).toBe(2);
    });

    it("replaces the old index with a unique index on the dedupe key", async () => {
      const messageId = await seedMessage();
      await createPre0023Table();

      const before = await indexNames();
      expect(before).toContain(`${PROBE}_attempt_type_occurred_unique`);

      await applyMigration(migration0023);

      const after = await indexNames();
      expect(after).not.toContain(`${PROBE}_attempt_type_occurred_unique`);
      expect(after).toContain(`${PROBE}_dedupe_key_unique`);
    });

    it("shows that the old index never constrained the rows without a send attempt", async () => {
      const messageId = await seedMessage();
      await createPre0023Table();

      const insert = (id: string) =>
        env.DB.prepare(
          `INSERT INTO \`${PROBE}\`
             (id, email_message_id, send_attempt_id, event_type, raw_payload, occurred_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(id, messageId, null, "delivered", "{}", OCCURRED_AT, NOW)
          .run();

      await insert(crypto.randomUUID());
      await insert(crypto.randomUUID());

      const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM \`${PROBE}\``).first<{
        total: number;
      }>();
      expect(count!.total).toBe(2);
    });

    it("rejects a second row that carries the same dedupe key", async () => {
      const messageId = await seedMessage();
      const attemptId = await seedAttempt(messageId);
      await createPre0023Table();
      await applyMigration(migration0023);

      const dedupeKey =
        "v1|attempt:attempt_001|type:delivered|recipient:delivered@example.com|at:x";
      await env.DB.prepare(
        `INSERT INTO \`${PROBE}\`
           (id, email_message_id, send_attempt_id, event_type, occurred_at, created_at, dedupe_key)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(crypto.randomUUID(), messageId, attemptId, "delivered", OCCURRED_AT, NOW, dedupeKey)
        .run();

      await expect(
        env.DB.prepare(
          `INSERT INTO \`${PROBE}\`
             (id, email_message_id, send_attempt_id, event_type, occurred_at, created_at, dedupe_key)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(crypto.randomUUID(), messageId, attemptId, "delivered", OCCURRED_AT, NOW, dedupeKey)
          .run(),
      ).rejects.toThrow(/UNIQUE constraint failed/);
    });

    it("keeps the dedupe key when the send attempt is deleted", async () => {
      const messageId = await seedMessage();
      const attemptId = await seedAttempt(messageId);
      await createPre0023Table();
      await applyMigration(migration0023);

      const dedupeKey =
        "v1|attempt:attempt_001|type:delivered|recipient:delivered@example.com|at:x";
      const eventId = crypto.randomUUID();
      await env.DB.prepare(
        `INSERT INTO \`${PROBE}\`
           (id, email_message_id, send_attempt_id, event_type, occurred_at, created_at, dedupe_key)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(eventId, messageId, attemptId, "delivered", OCCURRED_AT, NOW, dedupeKey)
        .run();

      await env.DB.prepare("DELETE FROM send_attempts WHERE id = ?").bind(attemptId).run();

      const row = await env.DB.prepare(
        `SELECT send_attempt_id, dedupe_key FROM \`${PROBE}\` WHERE id = ?`,
      )
        .bind(eventId)
        .first<{ send_attempt_id: string | null; dedupe_key: string }>();

      expect(row!.send_attempt_id).toBeNull();
      expect(row!.dedupe_key).toBe(dedupeKey);
    });

    it("swallows the insert of the previous Worker version, which writes no dedupe key", async () => {
      const messageId = await seedMessage();
      const attemptId = await seedAttempt(messageId);
      await createPre0023Table();
      await applyMigration(migration0023);

      const oldInsert = (id: string) =>
        env.DB.prepare(
          `INSERT INTO \`${PROBE}\`
             (id, email_message_id, send_attempt_id, event_type, raw_payload, occurred_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT DO NOTHING
           RETURNING id`,
        )
          .bind(id, messageId, attemptId, "delivered", "{}", OCCURRED_AT, NOW)
          .all<{ id: string }>();

      const first = await oldInsert(crypto.randomUUID());
      expect(first.results).toHaveLength(1);

      const second = await oldInsert(crypto.randomUUID());
      expect(second.results).toHaveLength(0);

      const count = await env.DB.prepare(`SELECT COUNT(*) AS total FROM \`${PROBE}\``).first<{
        total: number;
      }>();
      expect(count!.total).toBe(1);
    });

    it("fails the insert of the previous Worker version when the conflict is not swallowed", async () => {
      const messageId = await seedMessage();
      const attemptId = await seedAttempt(messageId);
      await createPre0023Table();
      await applyMigration(migration0023);

      const insert = (id: string) =>
        env.DB.prepare(
          `INSERT INTO \`${PROBE}\`
             (id, email_message_id, send_attempt_id, event_type, raw_payload, occurred_at, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
          .bind(id, messageId, attemptId, "delivered", "{}", OCCURRED_AT, NOW)
          .run();

      await insert(crypto.randomUUID());

      await expect(insert(crypto.randomUUID())).rejects.toThrow(/UNIQUE constraint failed/);
    });
  });
});

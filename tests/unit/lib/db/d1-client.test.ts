import { describe, it, expect } from "vitest";
import { createD1Db } from "@/lib/db/d1-client";
import { emailProviders, providerHealth } from "@/lib/db/schema";

interface RecordedStatement {
  statement: string;
  params: unknown[];
  session: string;
}

interface StatementRecorder {
  executed: RecordedStatement[];
}

/**
 * Mirrors the Cloudflare runtime: `D1Database` keeps its session in a private
 * field and `D1PreparedStatement` keeps its session in another one, so a
 * method invoked with a foreign receiver (a `Proxy`) fails the brand check.
 */
class FakePreparedStatement {
  readonly #dbSession: string;
  readonly #recorder: StatementRecorder;
  readonly statement: string;
  readonly params: unknown[];

  constructor(
    dbSession: string,
    recorder: StatementRecorder,
    statement: string,
    params: unknown[] = [],
  ) {
    this.#dbSession = dbSession;
    this.#recorder = recorder;
    this.statement = statement;
    this.params = params;
  }

  bind(...values: unknown[]): FakePreparedStatement {
    return new FakePreparedStatement(this.#dbSession, this.#recorder, this.statement, values);
  }

  async all(): Promise<{ results: unknown[]; success: true }> {
    this.#record();
    return { results: [], success: true };
  }

  async run(): Promise<{ success: true; meta: { changes: number } }> {
    this.#record();
    return { success: true, meta: { changes: 0 } };
  }

  #record(): void {
    this.#recorder.executed.push({
      statement: this.statement,
      params: this.params,
      session: this.#dbSession,
    });
  }
}

class FakeD1Database {
  readonly #alwaysPrimarySession = { name: "primary-session" };
  readonly recorder: StatementRecorder = { executed: [] };

  get executed(): RecordedStatement[] {
    return this.recorder.executed;
  }

  prepare(query: string): FakePreparedStatement {
    return new FakePreparedStatement(this.#alwaysPrimarySession.name, this.recorder, query);
  }

  async batch(statements: FakePreparedStatement[]): Promise<unknown[]> {
    const session = this.#alwaysPrimarySession.name;
    this.recorder.executed.push(
      ...statements.map((statement) => ({
        statement: statement.statement,
        params: statement.params,
        session,
      })),
    );
    return statements.map(() => ({ success: true, meta: { changes: 0 } }));
  }
}

type D1Binding = Parameters<typeof createD1Db>[0];

function createDb(fake: FakeD1Database) {
  return createD1Db(fake as unknown as D1Binding);
}

describe("createD1Db", () => {
  it("runs a D1 batch through the wrapped binding", async () => {
    const fake = new FakeD1Database();
    const db = createDb(fake);

    await expect(
      db.batch([
        db.insert(emailProviders).values({
          organizationId: "org_001",
          providerId: "provider_001",
          displayName: "Resend Prod",
          encryptedCredentials: "enc_creds",
        }),
        db.insert(providerHealth).values({ emailProviderId: "provider_row_001" }),
      ]),
    ).resolves.toHaveLength(2);

    expect(fake.executed).toHaveLength(2);
    expect(fake.executed[0]?.statement).toContain('insert into "email_providers"');
    expect(fake.executed[1]?.statement).toContain('insert into "provider_health"');
    expect(fake.executed.every((entry) => entry.session === "primary-session")).toBe(true);
  });

  it("keeps the real D1 instance as the receiver of native statement methods", async () => {
    const fake = new FakeD1Database();
    const db = createDb(fake);
    const client = (db as unknown as { $client: FakeD1Database }).$client;

    const statement = client.prepare("select 1");

    await expect(statement.all()).resolves.toEqual({ results: [], success: true });
    expect(statement.statement).toBe("select 1");
  });

  it("converts Date parameters to ISO strings and leaves other values untouched", async () => {
    const fake = new FakeD1Database();
    const db = createDb(fake);
    const createdAt = new Date("2026-12-03T10:00:00.000Z");
    const row = {
      organizationId: "org_001",
      providerId: "provider_001",
      displayName: "Resend Prod",
      encryptedCredentials: "enc_creds",
      isEnabled: true,
      priority: 100,
      createdAt,
      updatedAt: createdAt,
    } as unknown as typeof emailProviders.$inferInsert;

    await db.insert(emailProviders).values(row);

    const params = fake.executed[0]?.params ?? [];
    expect(params).toContain("2026-12-03T10:00:00.000Z");
    expect(params).toContain("Resend Prod");
    expect(params).toContain(100);
    expect(params.some((value) => value instanceof Date)).toBe(false);
  });
});

import { env } from "cloudflare:workers";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import * as schema from "@/lib/db/schema";
import {
  ADMIN_PASSWORD_RESET_TTL_SECONDS,
  consumeAdminPasswordReset,
  createAdminPasswordReset,
} from "@/lib/admin-password-resets";
import { sha256Hex } from "@/lib/crypto";

let db: DrizzleD1Database<typeof schema>;

const USER_ID = "user_reset_target";
const USER_EMAIL = "locked-out@esiray.test";

const now = () => new Date().toISOString();

beforeAll(() => {
  db = drizzle(env.DB, { schema });
});

beforeEach(async () => {
  for (const table of [
    "admin_password_resets",
    "platform_audit_logs",
    "session",
    "account",
    "user",
  ]) {
    await env.DB.exec(`DELETE FROM ${table}`);
  }

  await db.insert(schema.user).values({
    id: USER_ID,
    name: "Locked Out",
    email: USER_EMAIL,
    emailVerified: false,
    role: "user",
    banned: false,
    createdAt: now(),
    updatedAt: now(),
  });

  await db.insert(schema.account).values({
    id: "account_reset_target",
    issuer: "local:credential",
    accountId: USER_ID,
    providerId: "credential",
    userId: USER_ID,
    password: "old-password-hash",
    createdAt: now(),
    updatedAt: now(),
  });

  await db.insert(schema.session).values({
    id: "session_reset_target",
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    token: "session-token-reset-target",
    userId: USER_ID,
    createdAt: now(),
    updatedAt: now(),
  });
});

async function sessionCount(): Promise<number> {
  const rows = await db.select({ id: schema.session.id }).from(schema.session);
  return rows.length;
}

async function credentialPassword(): Promise<string | null> {
  const [row] = await db
    .select({ password: schema.account.password })
    .from(schema.account)
    .where(eq(schema.account.userId, USER_ID))
    .limit(1);
  return row?.password ?? null;
}

describe("admin password resets on real D1", () => {
  it("stores only the token hash and revokes every session of the account", async () => {
    const created = await createAdminPasswordReset(db, {
      email: USER_EMAIL,
      actorUserId: USER_ID,
      reason: "Verified by phone",
    });

    expect(await sessionCount()).toBe(0);

    const [row] = await db.select().from(schema.adminPasswordResets);
    expect(row?.tokenHash).toBe(await sha256Hex(created.token));
    expect(row?.tokenHash).not.toBe(created.token);
    expect(row?.reason).toBe("Verified by phone");
    expect(new Date(created.expiresAt).getTime()).toBeGreaterThan(
      Date.now() + (ADMIN_PASSWORD_RESET_TTL_SECONDS - 60) * 1000,
    );
  });

  it("sets the new password, revokes sessions and refuses a second use", async () => {
    const created = await createAdminPasswordReset(db, {
      email: USER_EMAIL,
      actorUserId: USER_ID,
      reason: "Verified by phone",
    });

    await db.insert(schema.session).values({
      id: "session_after_issue",
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      token: "session-token-after-issue",
      userId: USER_ID,
      createdAt: now(),
      updatedAt: now(),
    });

    await consumeAdminPasswordReset(db, {
      token: created.token,
      newPassword: "brand-new-password",
    });

    const nextPassword = await credentialPassword();
    expect(nextPassword).toBeTruthy();
    expect(nextPassword).not.toBe("old-password-hash");
    expect(await sessionCount()).toBe(0);

    const [row] = await db.select().from(schema.adminPasswordResets);
    expect(row?.usedAt).toBeTruthy();

    await expect(
      consumeAdminPasswordReset(db, { token: created.token, newPassword: "another-password" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("rejects an expired link", async () => {
    const issuedAt = new Date(Date.now() - (ADMIN_PASSWORD_RESET_TTL_SECONDS + 60) * 1000);
    const created = await createAdminPasswordReset(db, {
      email: USER_EMAIL,
      actorUserId: USER_ID,
      reason: "Verified by phone",
      now: issuedAt,
    });

    await expect(
      consumeAdminPasswordReset(db, { token: created.token, newPassword: "brand-new-password" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    expect(await credentialPassword()).toBe("old-password-hash");
  });

  it("revokes an earlier live link when a new one is issued", async () => {
    const first = await createAdminPasswordReset(db, {
      email: USER_EMAIL,
      actorUserId: USER_ID,
      reason: "First request",
    });
    const second = await createAdminPasswordReset(db, {
      email: USER_EMAIL,
      actorUserId: USER_ID,
      reason: "Second request",
    });

    expect(first.token).not.toBe(second.token);

    await expect(
      consumeAdminPasswordReset(db, { token: first.token, newPassword: "brand-new-password" }),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    await expect(
      consumeAdminPasswordReset(db, { token: second.token, newPassword: "brand-new-password" }),
    ).resolves.toEqual({ userId: USER_ID, email: USER_EMAIL });
  });

  it("creates a credential account when the account has no password yet", async () => {
    await db.delete(schema.account);

    const created = await createAdminPasswordReset(db, {
      email: USER_EMAIL,
      actorUserId: USER_ID,
      reason: "Verified by phone",
    });

    await consumeAdminPasswordReset(db, {
      token: created.token,
      newPassword: "brand-new-password",
    });

    const [row] = await db.select().from(schema.account).where(eq(schema.account.userId, USER_ID));
    expect(row).toMatchObject({
      userId: USER_ID,
      accountId: USER_ID,
      providerId: "credential",
      issuer: "local:credential",
    });
    expect(row?.password).toBeTruthy();
  });
});

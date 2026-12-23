import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("better-auth/crypto", () => ({
  hashPassword: vi.fn(async (password: string) => `hashed:${password}`),
}));

import { hashPassword } from "better-auth/crypto";
import {
  ADMIN_PASSWORD_RESET_TTL_SECONDS,
  consumeAdminPasswordReset,
  createAdminPasswordReset,
} from "@/lib/admin-password-resets";
import { sha256Hex } from "@/lib/crypto";
import { mockDb } from "../actions/_db-mock";

const mockedHashPassword = vi.mocked(hashPassword);

const NOW = new Date("2026-11-16T10:00:00.000Z");
const USER_ROW = { id: "user_001", email: "member@esiray.test" };
const HEX_64 = /^[0-9a-f]{64}$/;

function expiryFor(now: Date): string {
  return new Date(now.getTime() + ADMIN_PASSWORD_RESET_TTL_SECONDS * 1000).toISOString();
}

describe("createAdminPasswordReset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("throws when no account exists for the email address", async () => {
    const { db } = mockDb({ selectRows: [[]] });

    await expect(
      createAdminPasswordReset(db, {
        email: "ghost@esiray.test",
        actorUserId: "user_admin",
        reason: "Verified by phone",
        now: NOW,
      }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });
  });

  it("returns a random token, the account email and a 30-minute expiry", async () => {
    const { db } = mockDb({ selectRows: [[USER_ROW]] });

    const result = await createAdminPasswordReset(db, {
      email: "  Member@ESIray.test  ",
      actorUserId: "user_admin",
      reason: "Verified by phone",
      now: NOW,
    });

    expect(result.userId).toBe("user_001");
    expect(result.email).toBe("member@esiray.test");
    expect(result.token).toMatch(HEX_64);
    expect(result.expiresAt).toBe(expiryFor(NOW));
    expect(result.token).toHaveLength(64);
  });

  it("persists only the SHA-256 hash of the token", async () => {
    const { db, values } = mockDb({ selectRows: [[USER_ROW]] });

    const result = await createAdminPasswordReset(db, {
      email: "member@esiray.test",
      actorUserId: "user_admin",
      reason: "Verified by phone",
      now: NOW,
    });

    const insertPayload = values.mock.calls[0]?.[0] as Record<string, unknown>;
    const expectedHash = await sha256Hex(result.token);
    expect(insertPayload.tokenHash).toBe(expectedHash);
    expect(JSON.stringify(insertPayload)).not.toContain(result.token);
    expect(insertPayload).toMatchObject({
      userId: "user_001",
      expiresAt: expiryFor(NOW),
      issuedByUserId: "user_admin",
      reason: "Verified by phone",
      createdAt: NOW.toISOString(),
    });
  });

  it("revokes earlier live links, inserts the new one and signs the user out in one batch", async () => {
    const { db, history } = mockDb({ selectRows: [[USER_ROW]] });

    await createAdminPasswordReset(db, {
      email: "member@esiray.test",
      actorUserId: "user_admin",
      reason: "Verified by phone",
      now: NOW,
    });

    const batches = history.filter((entry) => entry.method === "batch");
    expect(batches).toHaveLength(1);
    expect(batches[0]?.args[0]).toHaveLength(3);
    expect(history.some((entry) => entry.method === "updateWhere")).toBe(true);
    expect(history.some((entry) => entry.method === "values")).toBe(true);
    expect(history.some((entry) => entry.method === "deleteWhere")).toBe(true);
  });

  it("accepts a null reason for the uncommon case where the note is not needed", async () => {
    const { db, values } = mockDb({ selectRows: [[USER_ROW]] });

    await createAdminPasswordReset(db, {
      email: "member@esiray.test",
      actorUserId: "user_admin",
      reason: null,
      now: NOW,
    });

    expect(values.mock.calls[0]?.[0]).toMatchObject({ reason: null });
  });
});

describe("consumeAdminPasswordReset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedHashPassword.mockImplementation(async (password: string) => `hashed:${password}`);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const TOKEN = "a".repeat(64);
  const CLAIM_ROW = { id: "reset_001", userId: "user_001", email: "member@esiray.test" };

  it("rejects a token that is not 64 hex characters without touching the database", async () => {
    const { db, history } = mockDb();

    await expect(
      consumeAdminPasswordReset(db, { token: "not-a-token", newPassword: "new-password-1" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(history).toHaveLength(0);
  });

  it("rejects a password shorter than the minimum length", async () => {
    const { db, history } = mockDb();

    await expect(
      consumeAdminPasswordReset(db, { token: TOKEN, newPassword: "short" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(history).toHaveLength(0);
    expect(mockedHashPassword).not.toHaveBeenCalled();
  });

  it("rejects a password longer than the maximum length", async () => {
    const { db } = mockDb();

    await expect(
      consumeAdminPasswordReset(db, { token: TOKEN, newPassword: "x".repeat(129) }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
  });

  it("rejects an unknown token", async () => {
    const { db } = mockDb({ selectRows: [[]] });

    await expect(
      consumeAdminPasswordReset(db, { token: TOKEN, newPassword: "new-password-1" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });

    expect(mockedHashPassword).not.toHaveBeenCalled();
  });

  it("rejects a link that was already used, revoked or has expired", async () => {
    const { db } = mockDb({ selectRows: [[CLAIM_ROW]], updateRows: [] });

    await expect(
      consumeAdminPasswordReset(db, { token: TOKEN, newPassword: "new-password-1" }),
    ).rejects.toMatchObject({ code: "CONFLICT", statusCode: 409 });

    expect(mockedHashPassword).not.toHaveBeenCalled();
  });

  it("claims the token by its hash before writing the password", async () => {
    const { db, history } = mockDb({
      selectRows: [[CLAIM_ROW], [{ id: "account_001" }]],
      updateRows: [{ id: "reset_001" }],
    });

    await consumeAdminPasswordReset(db, {
      token: TOKEN.toUpperCase(),
      newPassword: "new-password-1",
      now: NOW,
    });

    const sets = history.filter((entry) => entry.method === "set").map((entry) => entry.args[0]);
    expect(sets).toHaveLength(2);
    expect(sets[0]).toMatchObject({ usedAt: NOW.toISOString() });
    expect(sets[1]).toMatchObject({ password: "hashed:new-password-1" });
  });

  it("updates the existing credential account and signs the user out afterwards", async () => {
    const { db, history } = mockDb({
      selectRows: [[CLAIM_ROW], [{ id: "account_001" }]],
      updateRows: [{ id: "reset_001" }],
    });

    const result = await consumeAdminPasswordReset(db, {
      token: TOKEN,
      newPassword: "new-password-1",
    });

    expect(result).toEqual({ userId: "user_001", email: "member@esiray.test" });
    expect(history.filter((entry) => entry.method === "insert")).toHaveLength(0);
    expect(history.some((entry) => entry.method === "deleteWhere")).toBe(true);

    const batches = history.filter((entry) => entry.method === "batch");
    expect(batches).toHaveLength(1);
    expect(batches[0]?.args[0]).toHaveLength(2);
  });

  it("creates a credential account when the user has none yet", async () => {
    const { db, history, values } = mockDb({
      selectRows: [[CLAIM_ROW], []],
      updateRows: [{ id: "reset_001" }],
    });

    await consumeAdminPasswordReset(db, { token: TOKEN, newPassword: "new-password-1" });

    expect(values).toHaveBeenCalledTimes(1);
    expect(values.mock.calls[0]?.[0]).toMatchObject({
      userId: "user_001",
      accountId: "user_001",
      providerId: "credential",
      issuer: "local:credential",
      password: "hashed:new-password-1",
    });
    expect(history.some((entry) => entry.method === "deleteWhere")).toBe(true);
  });
});

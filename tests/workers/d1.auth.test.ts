import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq, and } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";

let db: DrizzleD1Database<typeof schema>;

function getDb(): DrizzleD1Database<typeof schema> {
  return drizzle(env.DB, { schema });
}

const now = new Date().toISOString();

describe("Auth Schema — D1", () => {
  beforeAll(async () => {
    db = getDb();
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM session");
    await env.DB.exec("DELETE FROM account");
    await env.DB.exec("DELETE FROM verification");
    await env.DB.exec('DELETE FROM "user"');
  });

  // ─── User Table ───────────────────────────────────────────────────────

  describe("user", () => {
    it("inserts a user with all fields", async () => {
      const user = {
        id: "usr_test_001",
        name: "John Doe",
        email: "john@example.com",
        emailVerified: false,
        image: "https://example.com/avatar.jpg",
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(schema.user).values(user);
      const [result] = await db.select().from(schema.user).where(eq(schema.user.id, user.id));
      expect(result!.name).toBe("John Doe");
      expect(result!.email).toBe("john@example.com");
      expect(result!.image).toBe("https://example.com/avatar.jpg");
      expect(result!.role).toBe("user");
    });

    it("enforces unique email constraint", async () => {
      await db.insert(schema.user).values({
        id: "usr_001",
        name: "User 1",
        email: "same@example.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      await expect(
        db.insert(schema.user).values({
          id: "usr_002",
          name: "User 2",
          email: "same@example.com",
          emailVerified: false,
          role: "user",
          banned: false,
          createdAt: now,
          updatedAt: now,
        }),
      ).rejects.toThrow();
    });

    it("updates user role", async () => {
      await db.insert(schema.user).values({
        id: "usr_role",
        name: "Role User",
        email: "role@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      await db.update(schema.user).set({ role: "admin" }).where(eq(schema.user.id, "usr_role"));
      const [result] = await db.select().from(schema.user).where(eq(schema.user.id, "usr_role"));
      expect(result!.role).toBe("admin");
    });

    it("sets ban fields", async () => {
      await db.insert(schema.user).values({
        id: "usr_ban",
        name: "Ban User",
        email: "ban@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      await db
        .update(schema.user)
        .set({
          banned: true,
          banReason: "Spam",
          banExpires: "2026-12-31T00:00:00.000Z",
        })
        .where(eq(schema.user.id, "usr_ban"));
      const [result] = await db.select().from(schema.user).where(eq(schema.user.id, "usr_ban"));
      expect(result!.banned).toBe(true);
      expect(result!.banReason).toBe("Spam");
    });
  });

  // ─── Session Table ────────────────────────────────────────────────────

  describe("session", () => {
    it("inserts a session", async () => {
      await db.insert(schema.user).values({
        id: "usr_sess",
        name: "Session User",
        email: "sess@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      const session = {
        id: "sess_001",
        expiresAt: "2026-12-31T00:00:00.000Z",
        token: "session_token_abc",
        createdAt: now,
        updatedAt: now,
        ipAddress: "127.0.0.1",
        userAgent: "test-agent",
        userId: "usr_sess",
      };
      await db.insert(schema.session).values(session);
      const [result] = await db
        .select()
        .from(schema.session)
        .where(eq(schema.session.token, "session_token_abc"));
      expect(result!.userId).toBe("usr_sess");
      expect(result!.ipAddress).toBe("127.0.0.1");
    });

    it("enforces unique token constraint", async () => {
      await db.insert(schema.user).values({
        id: "usr_tok",
        name: "Token User",
        email: "tok@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(schema.session).values({
        id: "sess_a",
        expiresAt: "2026-12-31T00:00:00.000Z",
        token: "unique_token",
        createdAt: now,
        updatedAt: now,
        userId: "usr_tok",
      });
      await expect(
        db.insert(schema.session).values({
          id: "sess_b",
          expiresAt: "2026-12-31T00:00:00.000Z",
          token: "unique_token",
          createdAt: now,
          updatedAt: now,
          userId: "usr_tok",
        }),
      ).rejects.toThrow();
    });

    it("deletes sessions when user is deleted (cascade)", async () => {
      await db.insert(schema.user).values({
        id: "usr_cascade",
        name: "Cascade User",
        email: "cascade@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(schema.session).values({
        id: "sess_cascade",
        expiresAt: "2026-12-31T00:00:00.000Z",
        token: "cascade_token",
        createdAt: now,
        updatedAt: now,
        userId: "usr_cascade",
      });
      await db.delete(schema.user).where(eq(schema.user.id, "usr_cascade"));
      const sessions = await db
        .select()
        .from(schema.session)
        .where(eq(schema.session.userId, "usr_cascade"));
      expect(sessions).toHaveLength(0);
    });
  });

  // ─── Account Table ────────────────────────────────────────────────────

  describe("account", () => {
    it("inserts an account", async () => {
      await db.insert(schema.user).values({
        id: "usr_acct",
        name: "Account User",
        email: "acct@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      const account = {
        id: "acct_001",
        issuer: "github",
        accountId: "gh_12345",
        providerId: "github",
        userId: "usr_acct",
        accessToken: null,
        refreshToken: null,
        idToken: null,
        scope: "read:user",
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(schema.account).values(account);
      const [result] = await db
        .select()
        .from(schema.account)
        .where(eq(schema.account.id, "acct_001"));
      expect(result!.issuer).toBe("github");
      expect(result!.providerId).toBe("github");
    });

    it("enforces unique providerId+accountId constraint", async () => {
      await db.insert(schema.user).values({
        id: "usr_dup",
        name: "Dup User",
        email: "dup@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(schema.account).values({
        id: "acct_a",
        issuer: "github",
        accountId: "gh_dup",
        providerId: "github",
        userId: "usr_dup",
        createdAt: now,
        updatedAt: now,
      });
      await expect(
        db.insert(schema.account).values({
          id: "acct_b",
          issuer: "github",
          accountId: "gh_dup",
          providerId: "github",
          userId: "usr_dup",
          createdAt: now,
          updatedAt: now,
        }),
      ).rejects.toThrow();
    });
  });

  // ─── Verification Table ───────────────────────────────────────────────

  describe("verification", () => {
    it("inserts a verification token", async () => {
      const verification = {
        id: "ver_001",
        identifier: "email:verify:john@example.com",
        value: "verify_token_abc",
        expiresAt: "2026-12-31T00:00:00.000Z",
        createdAt: now,
        updatedAt: now,
      };
      await db.insert(schema.verification).values(verification);
      const [result] = await db
        .select()
        .from(schema.verification)
        .where(eq(schema.verification.id, "ver_001"));
      expect(result!.identifier).toBe("email:verify:john@example.com");
      expect(result!.value).toBe("verify_token_abc");
    });

    it("queries verification by identifier", async () => {
      await db.insert(schema.verification).values({
        id: "ver_q",
        identifier: "password:reset:user@test.com",
        value: "reset_token",
        expiresAt: "2026-12-31T00:00:00.000Z",
        createdAt: now,
        updatedAt: now,
      });
      const results = await db
        .select()
        .from(schema.verification)
        .where(eq(schema.verification.identifier, "password:reset:user@test.com"));
      expect(results).toHaveLength(1);
      expect(results[0]!.value).toBe("reset_token");
    });
  });

  // ─── Cross-table auth queries ────────────────────────────────────────

  describe("cross-table auth queries", () => {
    it("joins user with sessions", async () => {
      await db.insert(schema.user).values({
        id: "usr_join",
        name: "Join User",
        email: "join@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(schema.session).values({
        id: "sess_join",
        expiresAt: "2026-12-31T00:00:00.000Z",
        token: "join_token",
        createdAt: now,
        updatedAt: now,
        userId: "usr_join",
      });

      const results = await db
        .select({
          userName: schema.user.name,
          sessionToken: schema.session.token,
        })
        .from(schema.user)
        .innerJoin(schema.session, eq(schema.user.id, schema.session.userId))
        .where(eq(schema.user.id, "usr_join"));

      expect(results).toHaveLength(1);
      expect(results[0]!.userName).toBe("Join User");
      expect(results[0]!.sessionToken).toBe("join_token");
    });

    it("joins user with accounts", async () => {
      await db.insert(schema.user).values({
        id: "usr_acct_join",
        name: "Acct Join",
        email: "acctjoin@test.com",
        emailVerified: false,
        role: "user",
        banned: false,
        createdAt: now,
        updatedAt: now,
      });
      await db.insert(schema.account).values({
        id: "acct_join",
        issuer: "google",
        accountId: "goog_123",
        providerId: "google",
        userId: "usr_acct_join",
        createdAt: now,
        updatedAt: now,
      });

      const results = await db
        .select({
          userName: schema.user.name,
          accountIssuer: schema.account.issuer,
        })
        .from(schema.user)
        .innerJoin(schema.account, eq(schema.user.id, schema.account.userId))
        .where(eq(schema.user.id, "usr_acct_join"));

      expect(results).toHaveLength(1);
      expect(results[0]!.accountIssuer).toBe("google");
    });
  });
});

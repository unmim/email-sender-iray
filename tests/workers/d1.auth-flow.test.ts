import { env } from "cloudflare:workers";
import { drizzle, DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import * as schema from "@/lib/db/schema";
import { getAuth } from "@/lib/auth";

let db: DrizzleD1Database<typeof schema>;

describe("Better Auth sign-up flow — D1", () => {
  beforeAll(() => {
    db = drizzle(env.DB, { schema });
  });

  beforeEach(async () => {
    await env.DB.exec("DELETE FROM account");
    await env.DB.exec("DELETE FROM session");
    await env.DB.exec("DELETE FROM verification");
    await env.DB.exec('DELETE FROM "user"');
  });

  it("signs up a user without emitting SQL BEGIN/COMMIT (D1-safe transaction path)", async () => {
    const auth = getAuth();

    // signUpEmail exercises Better Auth's internal `runWithTransaction` path.
    // The drizzle adapter is configured with `provider: "sqlite"` and no
    // explicit `transaction` option, so its `transaction` stays `false` and
    // Better Auth falls back to a no-op — no SQL BEGIN/COMMIT is sent to D1.
    await expect(
      auth.api.signUpEmail({
        body: {
          email: "flow@test.com",
          password: "sup3r-secret-password",
          name: "Flow User",
        },
      }),
    ).resolves.toBeTruthy();

    const [createdUser] = await db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, "flow@test.com"));

    expect(createdUser).toBeDefined();
    expect(createdUser!.name).toBe("Flow User");
    expect(createdUser!.role).toBe("user");
  });
});

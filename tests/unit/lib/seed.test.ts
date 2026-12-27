import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

vi.mock("@/lib/auth", () => ({
  auth: { api: { signUpEmail: vi.fn() } },
  getAuth: vi.fn(),
}));

vi.mock("cloudflare:workers", () => ({ env: { DB: {} } }));

import { env } from "cloudflare:workers";
import { getDb } from "@/lib/db/db";
import { auth } from "@/lib/auth";
import { providerCatalog, plans, user, organizations, organizationMembers } from "@/lib/db/schema";
import { seed } from "@/lib/seed";
import { PROVIDER_CATALOG_SEED } from "@/lib/provider-catalog-data";
import { PLANS_SEED } from "@/lib/plans-data";

const mockedGetDb = vi.mocked(getDb);
const mockedSignUp = vi.mocked(auth.api.signUpEmail);

interface SeedDbMock {
  db: unknown;
  insertValues: ReturnType<typeof vi.fn>;
  setSpy: ReturnType<typeof vi.fn>;
}

function createSeedDb({
  catalogRows = [] as { slug: string }[],
  planRows = [] as { slug: string }[],
  userRows = [] as { id: string }[],
  orgRows = null as { id: string }[] | null,
  memberRows = null as { id: string }[] | null,
} = {}): SeedDbMock {
  const insertValues = vi.fn().mockResolvedValue(undefined);
  const updateWhere = vi.fn().mockResolvedValue(undefined);
  const setSpy = vi.fn(() => ({ where: updateWhere }));

  const whereRows = (rows: { id: string }[]): unknown => ({
    where: vi.fn().mockReturnValue({
      limit: vi.fn().mockResolvedValue(rows),
    }),
  });

  const db = {
    select: vi.fn().mockImplementation(() => ({
      from: vi.fn().mockImplementation((table: unknown) => {
        if (table === providerCatalog) return Promise.resolve(catalogRows);
        if (table === plans) return Promise.resolve(planRows);
        if (table === organizations) return whereRows(orgRows ?? userRows);
        if (table === organizationMembers) return whereRows(memberRows ?? userRows);
        return whereRows(userRows);
      }),
    })),
    insert: vi.fn().mockReturnValue({ values: insertValues }),
    update: vi.fn().mockReturnValue({ set: setSpy }),
  };

  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db, insertValues, setSpy };
}

function configureAdminEnv(): void {
  env.ADMIN_EMAIL = "root@esiray.test";
  env.ADMIN_PASSWORD = "test-only-fixture-passphrase-2026";
  env.ADMIN_NAME = "Site Admin";
  env.ALLOW_SEED = "true";
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  globalThis.__esiray_seeded = undefined;
  globalThis.__esiray_admin_seeded = undefined;
  env.ADMIN_EMAIL = undefined;
  env.ADMIN_PASSWORD = undefined;
  env.ADMIN_NAME = undefined;
  env.ALLOW_SEED = undefined;
  const rawEnv = env as unknown as Record<string, string | undefined>;
  rawEnv.ALLOW_DEPLOYED_BOOTSTRAP = undefined;
  rawEnv.BETTER_AUTH_URL = undefined;
  rawEnv.NEXT_PUBLIC_APP_URL = undefined;
});

describe("seed", () => {
  it("returns immediately when the process was already seeded", async () => {
    globalThis.__esiray_seeded = true;
    globalThis.__esiray_admin_seeded = true;
    configureAdminEnv();
    const { insertValues } = createSeedDb();

    await seed();

    expect(mockedGetDb).not.toHaveBeenCalled();
    expect(insertValues).not.toHaveBeenCalled();
    expect(mockedSignUp).not.toHaveBeenCalled();
  });

  it("skips everything when the D1 binding is missing", async () => {
    configureAdminEnv();
    const mockEnv = env as unknown as Record<string, unknown>;
    const binding = mockEnv.DB;
    mockEnv.DB = undefined;
    const { insertValues } = createSeedDb();
    try {
      await seed();
    } finally {
      mockEnv.DB = binding;
    }

    expect(mockedGetDb).not.toHaveBeenCalled();
    expect(insertValues).not.toHaveBeenCalled();
    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(globalThis.__esiray_seeded).toBeUndefined();
    expect(globalThis.__esiray_admin_seeded).toBeUndefined();
  });

  it("seeds catalog and plans but skips the admin when env vars are missing", async () => {
    const { insertValues } = createSeedDb();

    await seed();

    expect(insertValues).toHaveBeenNthCalledWith(1, PROVIDER_CATALOG_SEED);
    expect(insertValues).toHaveBeenNthCalledWith(2, PLANS_SEED);
    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(globalThis.__esiray_seeded).toBe(true);
    expect(globalThis.__esiray_admin_seeded).toBeUndefined();
  });

  it("stays silent and DB-free on warm requests once catalog seeding completed", async () => {
    const { insertValues } = createSeedDb();

    await seed();
    await seed();

    expect(mockedGetDb).toHaveBeenCalledTimes(1);
    expect(insertValues).toHaveBeenCalledTimes(2);
    expect(mockedSignUp).not.toHaveBeenCalled();
  });

  it("only inserts catalog slugs and plan slugs that are missing", async () => {
    const { insertValues } = createSeedDb({
      catalogRows: [{ slug: "resend" }],
      planRows: [{ slug: "free" }],
    });

    await seed();

    const catalogValues = insertValues.mock.calls[0]?.[0] as { slug: string }[];
    const planValues = insertValues.mock.calls[1]?.[0] as { slug: string }[];
    expect(catalogValues.map((row) => row.slug)).not.toContain("resend");
    expect(catalogValues).toHaveLength(PROVIDER_CATALOG_SEED.length - 1);
    expect(planValues.map((row) => row.slug)).not.toContain("free");
    expect(planValues).toHaveLength(PLANS_SEED.length - 1);
  });

  it("skips catalog and plan inserts when every slug already exists", async () => {
    const { insertValues } = createSeedDb({
      catalogRows: PROVIDER_CATALOG_SEED.map((entry) => ({
        slug: entry.slug ?? "",
      })),
      planRows: PLANS_SEED.map((entry) => ({ slug: entry.slug ?? "" })),
    });

    await seed();

    expect(insertValues).not.toHaveBeenCalled();
    expect(mockedSignUp).not.toHaveBeenCalled();
  });

  it("skips admin creation when ALLOW_SEED is not explicitly true", async () => {
    env.ADMIN_EMAIL = "root@esiray.test";
    env.ADMIN_PASSWORD = "test-only-fixture-passphrase-2026";
    env.ALLOW_SEED = undefined;
    const { insertValues } = createSeedDb();

    await seed();

    expect(insertValues).toHaveBeenCalledTimes(2);
    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(globalThis.__esiray_seeded).toBe(true);
    expect(globalThis.__esiray_admin_seeded).toBeUndefined();
  });

  it("runs only the admin phase when catalog seeding already completed", async () => {
    globalThis.__esiray_seeded = true;
    configureAdminEnv();
    const { insertValues } = createSeedDb({
      userRows: [{ id: "user_existing" }],
      orgRows: [{ id: "org_default" }],
      memberRows: [{ id: "member_1" }],
    });

    await seed();

    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(insertValues).not.toHaveBeenCalled();
    expect(globalThis.__esiray_seeded).toBe(true);
    expect(globalThis.__esiray_admin_seeded).toBe(true);
  });

  it("retries the admin phase on the next request after a failure", async () => {
    configureAdminEnv();
    mockedSignUp
      .mockRejectedValueOnce(new Error("D1 offline"))
      .mockResolvedValue({ user: { id: "admin_user_1" } } as never);
    const { insertValues } = createSeedDb();

    await expect(seed()).rejects.toThrow("D1 offline");
    expect(globalThis.__esiray_seeded).toBe(true);
    expect(globalThis.__esiray_admin_seeded).toBeUndefined();

    await seed();

    expect(mockedSignUp).toHaveBeenCalledTimes(2);
    expect(insertValues).toHaveBeenCalledTimes(4);
    expect(globalThis.__esiray_admin_seeded).toBe(true);
  });

  it("skips admin creation when the admin user already exists", async () => {
    configureAdminEnv();
    const { insertValues, setSpy } = createSeedDb({
      userRows: [{ id: "user_existing" }],
    });

    await seed();

    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    expect(insertValues).toHaveBeenCalledTimes(2);
    expect(globalThis.__esiray_seeded).toBe(true);
    expect(globalThis.__esiray_admin_seeded).toBe(true);
  });

  it("repairs a partial bootstrap when the admin exists but the org does not", async () => {
    configureAdminEnv();
    const { insertValues, setSpy } = createSeedDb({
      userRows: [{ id: "user_existing" }],
      orgRows: [],
      memberRows: [],
    });

    await seed();

    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(setSpy).not.toHaveBeenCalled();
    expect(insertValues).toHaveBeenCalledTimes(4);
    expect(insertValues).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        name: "Default Organization",
        slug: "default",
      }),
    );
    expect(insertValues).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        userId: "user_existing",
        role: "owner",
      }),
    );
    expect(globalThis.__esiray_seeded).toBe(true);
  });

  it("repairs a missing membership when the admin and org already exist", async () => {
    configureAdminEnv();
    const { insertValues } = createSeedDb({
      userRows: [{ id: "user_existing" }],
      orgRows: [{ id: "org_default" }],
      memberRows: [],
    });

    await seed();

    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(insertValues).toHaveBeenCalledTimes(3);
    expect(insertValues).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        organizationId: "org_default",
        userId: "user_existing",
        role: "owner",
      }),
    );
    expect(globalThis.__esiray_seeded).toBe(true);
  });

  it("creates the admin, default org, and owner membership on first launch", async () => {
    configureAdminEnv();
    mockedSignUp.mockResolvedValue({ user: { id: "admin_user_1" } } as never);
    const { insertValues, setSpy } = createSeedDb();

    await seed();

    expect(mockedSignUp).toHaveBeenCalledWith({
      body: {
        email: "root@esiray.test",
        password: "test-only-fixture-passphrase-2026",
        name: "Site Admin",
      },
    });
    expect(setSpy).toHaveBeenCalledWith({ role: "admin" });
    expect(insertValues).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({
        name: "Default Organization",
        slug: "default",
      }),
    );
    expect(insertValues).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({
        userId: "admin_user_1",
        role: "owner",
      }),
    );
    expect(globalThis.__esiray_seeded).toBe(true);
    expect(globalThis.__esiray_admin_seeded).toBe(true);
  });

  it("defaults the admin display name when ADMIN_NAME is unset", async () => {
    env.ADMIN_EMAIL = "root@esiray.test";
    env.ADMIN_PASSWORD = "test-only-fixture-passphrase-2026";
    env.ADMIN_NAME = undefined;
    env.ALLOW_SEED = "true";
    mockedSignUp.mockResolvedValue({ user: { id: "admin_user_1" } } as never);
    createSeedDb();

    await seed();

    expect(mockedSignUp).toHaveBeenCalledWith({
      body: {
        email: "root@esiray.test",
        password: "test-only-fixture-passphrase-2026",
        name: "Admin",
      },
    });
  });

  it("refuses a known default admin password without throwing or creating an admin", async () => {
    configureAdminEnv();
    env.ADMIN_PASSWORD = "changeme-strong-password";
    const { insertValues } = createSeedDb();

    await seed();

    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(insertValues).toHaveBeenCalledTimes(2);
    expect(globalThis.__esiray_seeded).toBe(true);
    expect(globalThis.__esiray_admin_seeded).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("seed.admin_bootstrap_refused"),
    );
  });

  it("refuses a short admin password and logs the refusal once", async () => {
    configureAdminEnv();
    env.ADMIN_PASSWORD = "admin123";
    createSeedDb();

    await seed();
    await seed();

    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("refuses admin creation in a deployed environment without the explicit flag", async () => {
    configureAdminEnv();
    const rawEnv = env as unknown as Record<string, string | undefined>;
    rawEnv.BETTER_AUTH_URL = "https://app.esiray.com";
    createSeedDb();

    await seed();

    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(globalThis.__esiray_admin_seeded).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("ALLOW_DEPLOYED_BOOTSTRAP"));
  });

  it("allows a deployed bootstrap with the explicit one-time flag", async () => {
    configureAdminEnv();
    const rawEnv = env as unknown as Record<string, string | undefined>;
    rawEnv.BETTER_AUTH_URL = "https://app.esiray.com";
    rawEnv.ALLOW_DEPLOYED_BOOTSTRAP = "true";
    mockedSignUp.mockResolvedValue({ user: { id: "admin_user_1" } } as never);
    createSeedDb();

    await seed();

    expect(mockedSignUp).toHaveBeenCalledTimes(1);
    expect(globalThis.__esiray_admin_seeded).toBe(true);
  });

  it("refuses the template admin email during a deployed bootstrap", async () => {
    configureAdminEnv();
    const rawEnv = env as unknown as Record<string, string | undefined>;
    rawEnv.BETTER_AUTH_URL = "https://app.esiray.com";
    rawEnv.ALLOW_DEPLOYED_BOOTSTRAP = "true";
    env.ADMIN_EMAIL = "admin@example.com";
    createSeedDb();

    await seed();

    expect(mockedSignUp).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("template ADMIN_EMAIL"));
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { resolveProviderById, resolveRouting } from "@/lib/routing";
import { emailProviders, providerCatalog } from "@/lib/db/schema";
import type { ProviderHealth } from "@/lib/db/schema";
import type { SQL } from "drizzle-orm";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";

const mockedGetDb = vi.mocked(getDb);

const PROVIDER = {
  id: "ep_001",
  providerId: "cat_resend",
  displayName: "Resend",
  encryptedCredentials: "enc",
  isEnabled: true,
  priority: 10,
  costOverrideMicros: null,
  catalogCostPerEmailMicros: "400",
  dailyLimit: null,
  monthlyLimit: null,
  providerSlug: "resend",
};

const PROVIDER_A = { ...PROVIDER, id: "ep_a", displayName: "Provider A", priority: 10 };
const PROVIDER_B = { ...PROVIDER, id: "ep_b", displayName: "Provider B", priority: 50 };
const PROVIDER_C = { ...PROVIDER, id: "ep_c", displayName: "Provider C", priority: 1 };

const HEALTH_OK: ProviderHealth = {
  id: "h1",
  emailProviderId: "ep_a",
  status: "healthy",
  consecutiveFailures: 0,
  lastFailureAt: null,
  lastSuccessAt: null,
  circuitOpenUntil: null,
  updatedAt: new Date().toISOString(),
};

const HEALTH_OPEN: ProviderHealth = {
  ...HEALTH_OK,
  id: "h2",
  emailProviderId: "ep_002",
  status: "down",
  consecutiveFailures: 5,
  circuitOpenUntil: new Date(Date.now() + 60_000).toISOString(),
};

interface Chain {
  select: ReturnType<typeof vi.fn>;
  from: ReturnType<typeof vi.fn>;
  leftJoin: ReturnType<typeof vi.fn>;
  where: ReturnType<typeof vi.fn>;
  orderBy: ReturnType<typeof vi.fn>;
  limit: ReturnType<typeof vi.fn>;
}

interface RoutingDbOptions {
  rules?: Record<string, unknown>[];
  providersByCall?: Record<string, unknown>[][];
  health?: Record<string, unknown>[];
}

function createRoutingDb({
  rules = [],
  providersByCall = [[]],
  health = [],
}: RoutingDbOptions = {}): Chain {
  let providerCall = 0;
  let phase: "rules" | "providers" | "health" = "rules";

  const chain: Chain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockImplementation(() => {
      phase = "providers";
      return Promise.resolve(rules);
    }),
    limit: vi.fn(),
  };

  chain.where = vi.fn().mockImplementation(() => {
    if (phase === "rules") {
      return chain;
    }
    if (phase === "providers") {
      const rows = providersByCall[providerCall] ?? [];
      providerCall += 1;
      if (providerCall >= providersByCall.length) phase = "health";
      return Promise.resolve(rows);
    }
    return Promise.resolve(health);
  });

  mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);
  return chain;
}

const dialect = new SQLiteSyncDialect();

interface WhereQuery {
  sql: string;
  params: unknown[];
}

function whereQueries(chain: Chain): WhereQuery[] {
  return chain.where.mock.calls.map(([condition]) => dialect.sqlToQuery(condition as SQL));
}

function providerWhereQuery(chain: Chain): WhereQuery {
  const query = whereQueries(chain).find((entry) => entry.sql.includes("email_providers"));
  if (!query) throw new Error("No provider where query was recorded");
  return query;
}

function ruleWhereQuery(chain: Chain): WhereQuery {
  const query = whereQueries(chain).find((entry) => entry.sql.includes("routing_rules"));
  if (!query) throw new Error("No routing rule where query was recorded");
  return query;
}

function healthWhereQuery(chain: Chain): WhereQuery {
  const query = whereQueries(chain).find((entry) => entry.sql.includes("provider_health"));
  if (!query) throw new Error("No provider health where query was recorded");
  return query;
}

function rule(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    matchType: "all",
    matchValue: null,
    providerOrder: JSON.stringify(["ep_b", "ep_a"]),
    isActive: true,
    priority: 1,
    ...overrides,
  };
}

describe("resolveRouting", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns empty when no providers exist", async () => {
    createRoutingDb({ rules: [], providersByCall: [[]], health: [] });
    await expect(resolveRouting("org_1", { fromAddress: "a@b.com" })).resolves.toEqual([]);
  });

  it("queries only active rules ordered by priority and projects provider columns", async () => {
    const chain = createRoutingDb({
      rules: [],
      providersByCall: [[PROVIDER_A]],
      health: [HEALTH_OK],
    });

    await resolveRouting("org_1", { fromAddress: "a@b.com" });

    expect(chain.orderBy).toHaveBeenCalledWith(expect.any(Object));
    const rulesQuery = ruleWhereQuery(chain);
    expect(rulesQuery.sql).toContain("routing_rules");
    expect(rulesQuery.sql).toContain("is_active");
    expect(rulesQuery.params).toContain("org_1");
    expect(rulesQuery.params).toContain(1);
    expect(rulesQuery.params).not.toContain(0);
    const providersQuery = providerWhereQuery(chain);
    expect(providersQuery.sql).toContain("organization_id");
    expect(providersQuery.sql).toContain("is_enabled");
    expect(providersQuery.params).toContain("org_1");
    expect(providersQuery.params).toContain(1);
    expect(providersQuery.params).not.toContain(0);
    expect(chain.select).toHaveBeenCalledWith(
      expect.objectContaining({
        id: emailProviders.id,
        providerId: emailProviders.providerId,
        displayName: emailProviders.displayName,
        encryptedCredentials: emailProviders.encryptedCredentials,
        isEnabled: emailProviders.isEnabled,
        priority: emailProviders.priority,
        costOverrideMicros: emailProviders.costOverrideMicros,
        catalogCostPerEmailMicros: providerCatalog.baseCostPerEmailMicros,
        dailyLimit: emailProviders.dailyLimit,
        monthlyLimit: emailProviders.monthlyLimit,
        providerSlug: providerCatalog.slug,
      }),
    );
  });

  it("uses all enabled providers when no rules match", async () => {
    createRoutingDb({
      rules: [],
      providersByCall: [[PROVIDER]],
      health: [{ ...HEALTH_OK, emailProviderId: "ep_001" }],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "sender@example.com",
    });
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("ep_001");
    expect(result[0]!.health?.status).toBe("healthy");
    expect(result[0]!.providerSlug).toBe("resend");
  });

  it("selects providers from a matchType=all rule in the rule's order, not by priority", async () => {
    const chain = createRoutingDb({
      rules: [rule()],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "anyone@anywhere.com",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_b", "ep_a"]);
    expect(result[0]!.health).toBeNull();
    const providersQuery = providerWhereQuery(chain);
    expect(providersQuery.sql).toContain("is_enabled");
    expect(providersQuery.sql).toContain(" in (");
    expect(providersQuery.params).toEqual(["org_1", 1, "ep_b", "ep_a"]);
    expect(healthWhereQuery(chain).params).toEqual(["ep_a", "ep_b"]);
  });

  it("filters non-string entries out of a rule's provider order", async () => {
    const chain = createRoutingDb({
      rules: [
        rule({
          providerOrder: JSON.stringify(["ep_b", 123, null, { id: "ep_x" }, "ep_a"]),
        }),
      ],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", { fromAddress: "a@b.com" });

    expect(result.map((p) => p.id)).toEqual(["ep_b", "ep_a"]);
    const providersQuery = providerWhereQuery(chain);
    expect(providersQuery.params).toEqual(["org_1", 1, "ep_b", "ep_a"]);
  });

  it("routes matching domain rules through the rule's provider order case-insensitively", async () => {
    createRoutingDb({
      rules: [rule({ matchType: "domain", matchValue: "Example.COM" })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [HEALTH_OK],
    });

    const matched = await resolveRouting("org_1", {
      fromAddress: "user@EXAMPLE.com",
    });
    expect(matched.map((p) => p.id)).toEqual(["ep_b", "ep_a"]);
  });

  it("falls through a non-matching domain rule to priority order", async () => {
    createRoutingDb({
      rules: [rule({ matchType: "domain", matchValue: "other.com" })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "user@example.com",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("treats a domain rule with an empty match value as non-matching", async () => {
    createRoutingDb({
      rules: [rule({ matchType: "domain", matchValue: null })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", { fromAddress: "a@b.com" });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("falls through a domain rule when the sender has no domain separator", async () => {
    createRoutingDb({
      rules: [rule({ matchType: "domain", matchValue: "example.com" })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", { fromAddress: "not-an-email" });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("routes matching tag rules through the rule's provider order", async () => {
    createRoutingDb({
      rules: [rule({ matchType: "tag", matchValue: "welcome" })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const matched = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
      tag: "welcome",
    });
    expect(matched.map((p) => p.id)).toEqual(["ep_b", "ep_a"]);
  });

  it("treats tag matching as case-sensitive", async () => {
    createRoutingDb({
      rules: [rule({ matchType: "tag", matchValue: "welcome" })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
      tag: "Welcome",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("falls through when the message tag does not match the rule", async () => {
    createRoutingDb({
      rules: [rule({ matchType: "tag", matchValue: "welcome" })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
      tag: "other",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("treats a tag rule with an empty match value as non-matching even for an untagged message", async () => {
    createRoutingDb({
      rules: [rule({ matchType: "tag", matchValue: null })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
      tag: null,
    });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("skips unknown match types", async () => {
    createRoutingDb({
      rules: [rule({ matchType: "magic", matchValue: "x" })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", { fromAddress: "a@b.com" });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("uses the first matching rule and ignores later matching rules", async () => {
    createRoutingDb({
      rules: [
        rule({ matchType: "domain", matchValue: "example.com" }),
        rule({ matchType: "all", providerOrder: JSON.stringify(["ep_a"]) }),
      ],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", { fromAddress: "user@example.com" });
    expect(result.map((p) => p.id)).toEqual(["ep_b", "ep_a"]);
  });

  it("skips a non-matching first rule and applies the next matching rule", async () => {
    createRoutingDb({
      rules: [
        rule({ matchType: "domain", matchValue: "other.com" }),
        rule({ matchType: "all", providerOrder: JSON.stringify(["ep_a"]) }),
      ],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", { fromAddress: "user@example.com" });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("skips providers whose circuit is open", async () => {
    createRoutingDb({
      rules: [],
      providersByCall: [
        [
          PROVIDER,
          {
            ...PROVIDER,
            id: "ep_002",
            displayName: "Down",
            priority: 5,
          },
        ],
      ],
      health: [HEALTH_OK, HEALTH_OPEN],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_001"]);
  });

  it("sorts providers by priority ascending when no rule applies", async () => {
    createRoutingDb({
      rules: [],
      providersByCall: [[PROVIDER_B, PROVIDER_A]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("orders the rule's providers by the rule's provider order, not by priority", async () => {
    createRoutingDb({
      rules: [rule({ providerOrder: JSON.stringify(["ep_a", "ep_b"]) })],
      providersByCall: [
        [
          { ...PROVIDER_B, priority: 10 },
          { ...PROVIDER_A, priority: 50 },
        ],
      ],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("sorts providers missing from the rule order after listed providers", async () => {
    createRoutingDb({
      rules: [rule({ providerOrder: JSON.stringify(["ep_b"]) })],
      providersByCall: [[PROVIDER_A, PROVIDER_B, PROVIDER_C]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_b", "ep_a", "ep_c"]);
  });

  it("keeps unlisted providers after every listed provider regardless of input order", async () => {
    createRoutingDb({
      rules: [rule({ providerOrder: JSON.stringify(["ep_a", "ep_c"]) })],
      providersByCall: [[PROVIDER_A, PROVIDER_B, PROVIDER_C]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_c", "ep_b"]);
  });

  it("ignores a provider order that is not a list of provider ids", async () => {
    const chain = createRoutingDb({
      rules: [rule({ providerOrder: JSON.stringify("ep_a") })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
    const providersQuery = providerWhereQuery(chain);
    expect(providersQuery.sql).not.toContain(" in (");
    expect(providersQuery.params).not.toContain("Stryker was here");
  });

  it("treats invalid JSON in providerOrder as no provider list", async () => {
    createRoutingDb({
      rules: [rule({ providerOrder: "not-json" })],
      providersByCall: [[PROVIDER_A, PROVIDER_B]],
      health: [],
    });

    const result = await resolveRouting("org_1", {
      fromAddress: "a@b.com",
    });
    expect(result.map((p) => p.id)).toEqual(["ep_a", "ep_b"]);
  });

  it("chunks a long provider order list across multiple provider queries", async () => {
    const ids = Array.from({ length: 120 }, (_, index) => `ep_${index}`);
    const providers = ids.map((id, index) => ({ ...PROVIDER, id, priority: index }));
    createRoutingDb({
      rules: [rule({ providerOrder: JSON.stringify(ids) })],
      providersByCall: [providers.slice(0, 98), providers.slice(98)],
      health: [],
    });

    const result = await resolveRouting("org_1", { fromAddress: "a@b.com" });
    expect(result).toHaveLength(120);
    expect(result[0]!.id).toBe("ep_0");
    expect(result[99]!.id).toBe("ep_99");
    expect(result[119]!.id).toBe("ep_119");
  });

  it("falls back to providerId when providerSlug is null", async () => {
    createRoutingDb({
      rules: [],
      providersByCall: [[{ ...PROVIDER, providerSlug: null }]],
      health: [],
    });

    const result = await resolveRouting("org_1", { fromAddress: "a@b.com" });
    expect(result[0]!.providerSlug).toBe("cat_resend");
  });
});

describe("resolveProviderById", () => {
  function createByIdDb(
    providerRows: Record<string, unknown>[],
    healthRows: Record<string, unknown>[],
  ): Chain {
    const chain: Chain = {
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      leftJoin: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      orderBy: vi.fn(),
      limit: vi.fn().mockResolvedValueOnce(providerRows).mockResolvedValueOnce(healthRows),
    };
    mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);
    return chain;
  }

  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns the provider with its health and projects catalog pricing", async () => {
    const chain = createByIdDb([PROVIDER], [HEALTH_OK]);

    const result = await resolveProviderById("org_1", "ep_001");

    expect(chain.select).toHaveBeenCalledWith(
      expect.objectContaining({
        id: emailProviders.id,
        providerId: emailProviders.providerId,
        providerSlug: providerCatalog.slug,
        catalogCostPerEmailMicros: providerCatalog.baseCostPerEmailMicros,
        dailyLimit: emailProviders.dailyLimit,
        monthlyLimit: emailProviders.monthlyLimit,
      }),
    );
    expect(result).toMatchObject({
      id: "ep_001",
      providerSlug: "resend",
      catalogCostPerEmailMicros: "400",
      health: expect.objectContaining({ status: "healthy" }),
    });
  });

  it("returns the provider with null health when no health row exists", async () => {
    createByIdDb([PROVIDER], []);

    const result = await resolveProviderById("org_1", "ep_001");

    expect(result?.health).toBeNull();
  });

  it("returns null when the provider is not found in the organization", async () => {
    const chain = createByIdDb([], []);

    const result = await resolveProviderById("org_1", "ep_missing");

    expect(result).toBeNull();
    expect(chain.limit).toHaveBeenCalledTimes(1);
  });
});

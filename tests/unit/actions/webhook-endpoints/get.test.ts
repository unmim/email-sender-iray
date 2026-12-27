import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { AuthorizationError } from "@/domain/errors";
import { getWebhookEndpoint } from "@/actions/webhook-endpoints/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role, userId: "user_1" } as unknown as Membership;
}

const NOW = new Date("2026-11-06T09:00:00.000Z");
const PREVIOUS_SECRET_EXPIRES_AT = "2026-11-06T10:00:00.000Z";

const ROW = {
  id: "wh_001",
  organizationId: "org_001",
  url: "https://hooks.example.com/esiray",
  secret: "enc_secret",
  previousSecret: "enc_previous",
  previousSecretExpiresAt: PREVIOUS_SECRET_EXPIRES_AT,
  subscribedEvents: '["delivered"]',
  isActive: true,
  createdAt: "2026-11-05T10:00:00.000Z",
};

function mockReadDb(options: {
  limitRows?: Record<string, unknown>[];
  orderByRows?: Record<string, unknown>[];
}) {
  const limit = vi.fn().mockResolvedValue(options.limitRows ?? []);
  const orderBy = vi.fn().mockResolvedValue(options.orderByRows ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({ limit, orderBy })),
      })),
    })),
  } as unknown as ReturnType<typeof getDb>);
  return { limit, orderBy };
}

describe("getWebhookEndpoint", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("admin"));
    mockReadDb({});
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("never returns the signing secret, even to an org admin", async () => {
    mockReadDb({ limitRows: [ROW] });

    const result = await getWebhookEndpoint({ id: "wh_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toMatchObject({
      id: "wh_001",
      url: "https://hooks.example.com/esiray",
      secret: "",
      subscribedEvents: ["delivered"],
      previousSecretExpiresAt: PREVIOUS_SECRET_EXPIRES_AT,
      hasPreviousSecret: true,
    });
    expect(result).not.toHaveProperty("previousSecret");
  });

  it("keeps a retired previous secret out of the response", async () => {
    mockReadDb({
      limitRows: [{ ...ROW, previousSecretExpiresAt: "2020-01-01T00:00:00.000Z" }],
    });

    const result = await getWebhookEndpoint({ id: "wh_001" });

    expect(result).toMatchObject({ secret: "", hasPreviousSecret: false });
    expect(JSON.stringify(result)).not.toContain("enc_previous");
  });

  it("redacts every secret in the organization list", async () => {
    const { orderBy } = mockReadDb({ orderByRows: [ROW, { ...ROW, id: "wh_002" }] });

    const result = await getWebhookEndpoint({ organizationId: "org_001" });

    expect(Array.isArray(result)).toBe(true);
    expect(orderBy).toHaveBeenCalledTimes(1);
    expect(result).toEqual([
      expect.objectContaining({ id: "wh_001", secret: "" }),
      expect.objectContaining({ id: "wh_002", secret: "" }),
    ]);
    expect(JSON.stringify(result)).not.toContain("enc_secret");
  });

  it("returns 404 when the endpoint does not exist", async () => {
    await expect(getWebhookEndpoint({ id: "missing" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("falls back to an empty event list when the stored JSON is invalid", async () => {
    mockReadDb({ limitRows: [{ ...ROW, subscribedEvents: "{broken" }] });

    const result = await getWebhookEndpoint({ id: "wh_001" });

    expect(result).toMatchObject({ subscribedEvents: [] });
  });

  it("returns an empty list when the organization has no endpoints", async () => {
    mockReadDb({ orderByRows: [] });

    await expect(getWebhookEndpoint({ organizationId: "org_001" })).resolves.toEqual([]);
  });

  it("propagates membership failures on a list read", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(getWebhookEndpoint({ organizationId: "org_forbidden" })).rejects.toThrow(
      "no access",
    );
  });

  it("returns a uniform 404 when the caller is not a member of the endpoint's org", async () => {
    mockReadDb({ limitRows: [ROW] });
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError("not a member"));

    await expect(getWebhookEndpoint({ id: "wh_001" })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
      message: "Webhook endpoint not found",
    });
  });

  it("requires an id or an organization", async () => {
    await expect(getWebhookEndpoint({})).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
  });
});

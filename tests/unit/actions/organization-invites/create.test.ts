import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/plan-limits", () => ({
  assertTeamMemberCap: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));
vi.mock("@/lib/app-url", () => ({
  buildAppUrl: vi.fn((path: string) => `https://esiray.test${path}`),
}));
vi.mock("@/lib/email/invite-emails", () => ({
  deliverOrganizationInviteEmail: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { assertTeamMemberCap } from "@/lib/plan-limits";
import { sha256Hex } from "@/lib/crypto";
import { recordAudit } from "@/actions/_lib/audit";
import { buildAppUrl } from "@/lib/app-url";
import { deliverOrganizationInviteEmail } from "@/lib/email/invite-emails";
import { PlanLimitError } from "@/domain/errors";
import { createOrganizationInvite } from "@/actions/organization-invites/create";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedCap = vi.mocked(assertTeamMemberCap);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedBuildAppUrl = vi.mocked(buildAppUrl);
const mockedDeliverInviteEmail = vi.mocked(deliverOrganizationInviteEmail);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return {
    id: "mem_001",
    organizationId: "org_001",
    userId: "user_1",
    role,
    user: { id: "user_1", email: "owner@test.com", name: "Owner", role: "user" },
  } as unknown as Membership;
}

const INVITE_ROW = {
  id: "inv_001",
  organizationId: "org_001",
  email: "new@example.com",
  role: "member",
  tokenHash: "stored-hash",
  invitedByUserId: "user_1",
  expiresAt: "2099-01-01T00:00:00.000Z",
  acceptedAt: null,
  createdAt: "2026-09-23T00:00:00.000Z",
};

function mockDb(options: {
  existing?: Record<string, unknown>[];
  organization?: Record<string, unknown>[];
  insertRows?: Record<string, unknown>[];
}): ReturnType<typeof vi.fn> {
  const values = vi.fn().mockReturnValue({
    returning: vi.fn().mockResolvedValue(options.insertRows ?? [INVITE_ROW]),
  });
  let selectCalls = 0;
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockImplementation(async () => {
        selectCalls += 1;
        return selectCalls === 1
          ? (options.existing ?? [])
          : (options.organization ?? [{ name: "Acme Inc" }]);
      }),
    }),
    insert: vi.fn().mockReturnValue({ values }),
  } as unknown as ReturnType<typeof getDb>);
  return values;
}

describe("createOrganizationInvite", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    mockedCap.mockResolvedValue(undefined);
    mockedBuildAppUrl.mockImplementation((path: string) => `https://esiray.test${path}`);
    mockedDeliverInviteEmail.mockResolvedValue({ status: "sent", providerMessageId: "msg_1" });
    mockDb({});
  });

  it("stores only the token hash and returns the raw token once", async () => {
    const values = mockDb({});
    const before = Date.now();

    const result = await createOrganizationInvite({
      organizationId: "org_001",
      email: "  New@Example.COM ",
    });

    expect(result.token).toMatch(/^[0-9a-f]{64}$/);
    expect(result).not.toHaveProperty("tokenHash");
    expect(result).toMatchObject({
      id: "inv_001",
      organizationId: "org_001",
      email: "new@example.com",
    });
    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mockedCap).toHaveBeenCalledWith("org_001");
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        actorUserId: "user_1",
        action: "invite.created",
        targetType: "organization_invite",
        targetId: "inv_001",
      }),
    );
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        email: "new@example.com",
        role: "member",
        invitedByUserId: "user_1",
        tokenHash: await sha256Hex(result.token),
        expiresAt: expect.any(String),
      }),
    );
    const inserted = values.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(inserted).not.toHaveProperty("token");
    const expiresRaw = inserted.expiresAt;
    const expiry = typeof expiresRaw === "string" ? Date.parse(expiresRaw) : Number.NaN;
    const sevenDays = 7 * 24 * 60 * 60 * 1000;
    expect(expiry).toBeGreaterThanOrEqual(before + sevenDays - 5000);
    expect(expiry).toBeLessThanOrEqual(before + sevenDays + 5000);
  });

  it("allows inviting an admin", async () => {
    const values = mockDb({ insertRows: [{ ...INVITE_ROW, role: "admin" }] });

    const result = await createOrganizationInvite({
      organizationId: "org_001",
      email: "admin@example.com",
      role: "admin",
    });

    expect(result.role).toBe("admin");
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ role: "admin" }));
  });

  it("propagates the plan member-cap error", async () => {
    mockedCap.mockRejectedValue(
      new PlanLimitError("Your plan allows up to 2 team members", "maxTeamMembers"),
    );

    await expect(
      createOrganizationInvite({ organizationId: "org_001", email: "a@b.com" }),
    ).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
      limitKey: "maxTeamMembers",
    });
  });

  it("returns 409 when an invite already exists for the email", async () => {
    mockDb({ existing: [{ id: "inv_existing" }] });

    await expect(
      createOrganizationInvite({ organizationId: "org_001", email: "new@example.com" }),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: "An invite already exists for this email",
    });
  });

  it("throws 400 for roles other than admin or member", async () => {
    await expect(
      createOrganizationInvite({
        organizationId: "org_001",
        email: "a@b.com",
        role: "owner",
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("rejects plain members with 403", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));

    await expect(
      createOrganizationInvite({ organizationId: "org_001", email: "a@b.com" }),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
    expect(mockedCap).not.toHaveBeenCalled();
  });

  it("throws 400 when organizationId or email is missing", async () => {
    await expect(
      createOrganizationInvite({ organizationId: "", email: "a@b.com" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    await expect(
      createOrganizationInvite({ organizationId: "org_001", email: "" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 500 when the insert returns no row", async () => {
    mockDb({ insertRows: [] });

    await expect(
      createOrganizationInvite({ organizationId: "org_001", email: "a@b.com" }),
    ).rejects.toMatchObject({ statusCode: 500, code: "INTERNAL_ERROR" });
  });

  it("emails the invitation with the organization name and the invite link", async () => {
    const result = await createOrganizationInvite({
      organizationId: "org_001",
      email: "new@example.com",
      role: "admin",
    });

    expect(mockedDeliverInviteEmail).toHaveBeenCalledWith("new@example.com", {
      url: `https://esiray.test/invite/${result.token}`,
      organizationName: "Acme Inc",
      inviterName: "Owner",
      role: "admin",
    });
    expect(result.emailDelivery).toEqual({ status: "sent" });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "invite.email_sent", targetId: "inv_001" }),
    );
  });

  it("still creates the invite when email delivery is unavailable", async () => {
    mockedDeliverInviteEmail.mockResolvedValue({
      status: "unavailable",
      reason: "binding-not-configured",
    });

    const result = await createOrganizationInvite({
      organizationId: "org_001",
      email: "new@example.com",
    });

    expect(result.emailDelivery).toEqual({
      status: "unavailable",
      reason: "binding-not-configured",
    });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "invite.email_unavailable" }),
    );
  });

  it("still creates the invite when the delivery call fails", async () => {
    mockedDeliverInviteEmail.mockResolvedValue({ status: "failed", code: "E_DELIVERY" });

    const result = await createOrganizationInvite({
      organizationId: "org_001",
      email: "new@example.com",
    });

    expect(result.emailDelivery).toEqual({ status: "failed", code: "E_DELIVERY" });
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "invite.email_failed" }),
    );
  });

  it("never lets a thrown delivery error fail the invitation", async () => {
    mockedDeliverInviteEmail.mockRejectedValue(new Error("boom"));

    const result = await createOrganizationInvite({
      organizationId: "org_001",
      email: "new@example.com",
    });

    expect(result.emailDelivery).toEqual({ status: "failed", code: "delivery-error" });
    expect(result.token).toMatch(/^[0-9a-f]{64}$/);
  });

  it("skips delivery when the public app URL is not configured", async () => {
    mockedBuildAppUrl.mockReturnValue(null);

    const result = await createOrganizationInvite({
      organizationId: "org_001",
      email: "new@example.com",
    });

    expect(mockedDeliverInviteEmail).not.toHaveBeenCalled();
    expect(result.emailDelivery).toEqual({
      status: "unavailable",
      reason: "app-url-not-configured",
    });
  });

  it("falls back to the inviter email when no display name is set", async () => {
    mockedVerifyMembership.mockResolvedValue({
      ...membershipWithRole("owner"),
      user: { id: "user_1", email: "owner@test.com", name: "", role: "user" },
    } as unknown as Membership);

    await createOrganizationInvite({ organizationId: "org_001", email: "new@example.com" });

    expect(mockedDeliverInviteEmail).toHaveBeenCalledWith(
      "new@example.com",
      expect.objectContaining({ inviterName: "owner@test.com" }),
    );
  });
});

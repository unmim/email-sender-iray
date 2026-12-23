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

import { getDb } from "@/lib/db/db";
import { getAuthenticatedSession } from "@/lib/services/auth";
import { assertTeamMemberCap } from "@/lib/plan-limits";
import { sha256Hex } from "@/lib/crypto";
import { recordAudit } from "@/actions/_lib/audit";
import { PlanLimitError } from "@/domain/errors";
import { acceptOrganizationInvite } from "@/actions/organization-invites/accept";

const mockedGetDb = vi.mocked(getDb);
const mockedGetSession = vi.mocked(getAuthenticatedSession);
const mockedAssertCap = vi.mocked(assertTeamMemberCap);
const mockedRecordAudit = vi.mocked(recordAudit);

type Session = Awaited<ReturnType<typeof getAuthenticatedSession>>;

function sessionWith(userId = "user_5", email = "invitee@example.com"): Session {
  return {
    user: { id: userId, email, name: "Invitee", role: "user" },
    session: { id: "sess_1" },
  } as unknown as Session;
}

const TOKEN = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

let STORED_TOKEN_HASH = "";

const INVITE_ROW = {
  id: "inv_001",
  organizationId: "org_001",
  email: "invitee@example.com",
  role: "admin",
  invitedByUserId: "user_1",
  expiresAt: "2099-01-01T00:00:00.000Z",
  acceptedAt: null,
  createdAt: "2026-09-23T00:00:00.000Z",
};

function storedInviteRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...INVITE_ROW, tokenHash: STORED_TOKEN_HASH, ...overrides };
}

function mockDb(options: {
  invite?: Record<string, unknown>[];
  existingMember?: Record<string, unknown>[];
  batchError?: Error;
}): ReturnType<typeof vi.fn> {
  const batch = options.batchError
    ? vi.fn().mockRejectedValue(options.batchError)
    : vi.fn().mockResolvedValue([]);
  const limit = vi
    .fn()
    .mockResolvedValueOnce(options.invite ?? [storedInviteRow()])
    .mockResolvedValueOnce(options.existingMember ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnValue({
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit,
    }),
    update: vi.fn().mockReturnValue({
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
    }),
    insert: vi.fn().mockReturnValue({
      values: vi.fn().mockReturnThis(),
    }),
    batch,
  } as unknown as ReturnType<typeof getDb>);
  return batch;
}

describe("acceptOrganizationInvite", () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    STORED_TOKEN_HASH = await sha256Hex(TOKEN);
    mockedGetSession.mockResolvedValue(sessionWith());
    mockedAssertCap.mockResolvedValue(undefined);
    mockedRecordAudit.mockResolvedValue(undefined);
    mockDb({});
  });

  it("marks the invite accepted and creates the membership", async () => {
    const batch = mockDb({});

    const result = await acceptOrganizationInvite({ token: TOKEN });

    expect(result).toMatchObject({
      organizationId: "org_001",
      userId: "user_5",
      role: "admin",
    });
    expect(result.id).toEqual(expect.any(String));
    expect(result.createdAt).toEqual(expect.any(String));
    expect(mockedGetSession).toHaveBeenCalledTimes(1);
    expect(mockedAssertCap).toHaveBeenCalledWith("org_001");
    expect(batch).toHaveBeenCalledTimes(1);
    expect(batch).toHaveBeenCalledWith([expect.anything(), expect.anything()]);
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        actorUserId: "user_5",
        action: "invite.accepted",
        targetType: "organization_invite",
        targetId: "inv_001",
      }),
    );
  });

  it("throws 400 when the token is missing", async () => {
    await expect(acceptOrganizationInvite({ token: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    expect(mockedGetSession).not.toHaveBeenCalled();
  });

  it("throws 400 for malformed tokens without touching the session or DB", async () => {
    mockedGetDb.mockClear();
    for (const malformed of ["tok_abc123", "zz", "x".repeat(63), "X".repeat(64)]) {
      await expect(acceptOrganizationInvite({ token: malformed })).rejects.toMatchObject({
        statusCode: 400,
        code: "VALIDATION_ERROR",
        message: "Invalid invite token",
      });
    }
    expect(mockedGetSession).not.toHaveBeenCalled();
    expect(mockedGetDb).not.toHaveBeenCalled();
  });

  it("throws 404 when no invite matches the token", async () => {
    mockDb({ invite: [] });

    await expect(acceptOrganizationInvite({ token: TOKEN })).rejects.toMatchObject({
      statusCode: 404,
      code: "NOT_FOUND",
    });
  });

  it("throws 400 when the invite has expired", async () => {
    mockDb({
      invite: [storedInviteRow({ expiresAt: "2020-01-01T00:00:00.000Z" })],
    });

    await expect(acceptOrganizationInvite({ token: TOKEN })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
      message: "Invite has expired",
    });
  });

  it("throws 409 when the invite was already accepted", async () => {
    mockDb({
      invite: [storedInviteRow({ acceptedAt: "2026-09-01T00:00:00.000Z" })],
    });

    await expect(acceptOrganizationInvite({ token: TOKEN })).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: "Invite has already been accepted",
    });
  });

  it("rejects acceptance when the session email does not match the invite", async () => {
    mockedGetSession.mockResolvedValue(sessionWith("user_5", "someone.else@example.com"));

    await expect(acceptOrganizationInvite({ token: TOKEN })).rejects.toMatchObject({
      statusCode: 403,
      code: "FORBIDDEN",
      message: "This invite was sent to a different email address",
    });
  });

  it("throws 409 when the user is already a member", async () => {
    mockDb({ existingMember: [{ id: "mem_existing" }] });

    await expect(acceptOrganizationInvite({ token: TOKEN })).rejects.toMatchObject({
      statusCode: 409,
      code: "CONFLICT",
      message: "You are already a member of this organization",
    });
  });

  it("blocks acceptance when the team-member cap is reached", async () => {
    const batch = mockDb({});
    mockedAssertCap.mockRejectedValue(
      new PlanLimitError("Your plan allows up to 2 team members", "maxTeamMembers"),
    );

    await expect(acceptOrganizationInvite({ token: TOKEN })).rejects.toMatchObject({
      statusCode: 402,
      code: "PLAN_LIMIT_REACHED",
    });
    expect(batch).not.toHaveBeenCalled();
    expect(mockedRecordAudit).not.toHaveBeenCalled();
  });

  it("propagates unexpected batch failures", async () => {
    const failure = new Error("D1_ERROR: batch failed");
    mockDb({ batchError: failure });

    await expect(acceptOrganizationInvite({ token: TOKEN })).rejects.toBe(failure);
  });
});

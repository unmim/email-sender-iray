import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { listSendAttempts } from "@/actions/send-attempts/get";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const MESSAGE_ROW = {
  organizationId: "org_001",
};

const ATTEMPT_ROWS = [
  {
    id: "sa_001",
    emailMessageId: "msg_001",
    emailProviderId: "ep_001",
    providerName: "My Resend",
    attemptNumber: 1,
    status: "success",
    providerMessageId: "provider_msg_123",
    errorCode: null,
    errorMessage: null,
    latencyMs: 210,
    costMicros: "400",
    createdAt: "2025-09-10T10:00:00.000Z",
  },
  {
    id: "sa_002",
    emailMessageId: "msg_001",
    emailProviderId: null,
    providerName: null,
    attemptNumber: 1,
    status: "failed",
    providerMessageId: null,
    errorCode: "SUPPRESSED",
    errorMessage: "Suppressed recipients: a@b.com",
    latencyMs: null,
    costMicros: "0",
    createdAt: "2025-09-10T10:00:01.000Z",
  },
];

function mockDb(rowsByCall: Record<string, unknown>[][]): void {
  let call = 0;
  const chain = {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    orderBy: vi.fn().mockReturnThis(),
    limit: vi.fn(() => {
      const rows = rowsByCall[call] ?? [];
      call += 1;
      return {
        offset: vi.fn(() => Promise.resolve(rows)),
        then: (resolve: (value: unknown) => void) => resolve(rows),
      };
    }),
  };
  mockedGetDb.mockReturnValue(chain as unknown as ReturnType<typeof getDb>);
}

describe("listSendAttempts", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockDb([[MESSAGE_ROW], ATTEMPT_ROWS]);
  });

  it("returns attempts including the joined provider name", async () => {
    const result = await listSendAttempts({ emailMessageId: "msg_001" });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(result).toHaveLength(2);
    expect(result[0]?.providerName).toBe("My Resend");
    expect(result[0]?.status).toBe("success");
    expect(result[1]?.providerName).toBeNull();
    expect(result[1]?.errorCode).toBe("SUPPRESSED");
  });

  it("throws 404 when the message does not exist", async () => {
    mockDb([[]]);

    await expect(listSendAttempts({ emailMessageId: "msg_ghost" })).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it("requires emailMessageId", async () => {
    await expect(listSendAttempts({ emailMessageId: "" })).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});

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
import { createSendAttempt } from "@/actions/send-attempts/create";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membershipWithRole(role: string): Membership {
  return { role } as unknown as Membership;
}

const MESSAGE_ROW = { organizationId: "org_001" };

const INSERTED_ROW = {
  id: "sa_001",
  emailMessageId: "msg_001",
  emailProviderId: "ep_001",
  attemptNumber: 1,
  status: "success",
  providerMessageId: "provider_msg_123",
  errorCode: null,
  errorMessage: null,
  latencyMs: 210,
  costMicros: "400",
  createdAt: "2026-09-20T04:00:00.000Z",
};

const BASE_INPUT = {
  emailMessageId: "msg_001",
  emailProviderId: "ep_001",
  attemptNumber: 1,
  status: "success" as const,
};

function mockCreateDb(options: {
  message?: Record<string, unknown>[];
  provider?: Record<string, unknown>[];
  inserted?: Record<string, unknown>[];
}): { values: ReturnType<typeof vi.fn> } {
  const values = vi.fn().mockReturnThis();
  const returning = vi.fn().mockResolvedValue(options.inserted ?? []);
  const limit = vi
    .fn()
    .mockResolvedValueOnce(options.message ?? [])
    .mockResolvedValue(options.provider ?? options.message ?? []);
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
    insert: vi.fn().mockReturnThis(),
    values,
    returning,
  } as unknown as ReturnType<typeof getDb>);
  return { values };
}

describe("createSendAttempt", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    mockCreateDb({ message: [MESSAGE_ROW], inserted: [INSERTED_ROW] });
  });

  it("inserts the attempt after verifying membership on the message's org", async () => {
    const { values } = mockCreateDb({
      message: [MESSAGE_ROW],
      inserted: [INSERTED_ROW],
    });

    const result = await createSendAttempt({
      ...BASE_INPUT,
      providerMessageId: "provider_msg_123",
      latencyMs: 210,
      costMicros: "400",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        emailMessageId: "msg_001",
        emailProviderId: "ep_001",
        attemptNumber: 1,
        status: "success",
        providerMessageId: "provider_msg_123",
        errorCode: null,
        errorMessage: null,
        latencyMs: 210,
        costMicros: "400",
      }),
    );
    expect(result).toEqual(INSERTED_ROW);
  });

  it("defaults optional fields when only the required ones are provided", async () => {
    const { values } = mockCreateDb({
      message: [MESSAGE_ROW],
      inserted: [INSERTED_ROW],
    });

    await createSendAttempt(BASE_INPUT);

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        providerMessageId: null,
        errorCode: null,
        errorMessage: null,
        latencyMs: null,
        costMicros: "0",
      }),
    );
  });

  it("records failure details for a failed attempt", async () => {
    const failedRow = {
      ...INSERTED_ROW,
      id: "sa_002",
      status: "failed",
      providerMessageId: null,
      errorCode: "HTTP_401",
      errorMessage: "Unauthenticated",
      latencyMs: 55,
      costMicros: "0",
    };
    const { values } = mockCreateDb({
      message: [MESSAGE_ROW],
      inserted: [failedRow],
    });

    const result = await createSendAttempt({
      ...BASE_INPUT,
      status: "failed",
      attemptNumber: 2,
      errorCode: "HTTP_401",
      errorMessage: "Unauthenticated",
      latencyMs: 55,
      costMicros: "0",
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        attemptNumber: 2,
        errorCode: "HTTP_401",
        errorMessage: "Unauthenticated",
      }),
    );
    expect(result.id).toBe("sa_002");
  });

  it("throws 400 when required fields are missing", async () => {
    await expect(createSendAttempt({ ...BASE_INPUT, emailMessageId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(createSendAttempt({ ...BASE_INPUT, emailProviderId: "" })).rejects.toMatchObject({
      statusCode: 400,
      code: "VALIDATION_ERROR",
    });
    await expect(
      createSendAttempt({
        ...BASE_INPUT,
        attemptNumber: undefined as unknown as number,
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    await expect(
      createSendAttempt({ ...BASE_INPUT, status: "" as unknown as "success" }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the parent message does not exist", async () => {
    mockCreateDb({ message: [], inserted: [] });

    await expect(
      createSendAttempt({ ...BASE_INPUT, emailMessageId: "msg_ghost" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 500 when the insert returns no row", async () => {
    mockCreateDb({ message: [MESSAGE_ROW], inserted: [] });

    await expect(createSendAttempt(BASE_INPUT)).rejects.toMatchObject({
      statusCode: 500,
      code: "INTERNAL_ERROR",
    });
  });

  it("propagates membership failures", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("Not a member of this organization"));

    await expect(createSendAttempt(BASE_INPUT)).rejects.toThrow(
      "Not a member of this organization",
    );
  });

  it("throws 404 when the provider does not exist", async () => {
    mockCreateDb({ message: [MESSAGE_ROW], provider: [], inserted: [] });

    await expect(
      createSendAttempt({ ...BASE_INPUT, emailProviderId: "ep_ghost" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });

  it("throws 404 when the provider belongs to another organization", async () => {
    mockCreateDb({
      message: [MESSAGE_ROW],
      provider: [{ organizationId: "org_other" }],
      inserted: [],
    });

    await expect(
      createSendAttempt({ ...BASE_INPUT, emailProviderId: "ep_foreign" }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
  });
});

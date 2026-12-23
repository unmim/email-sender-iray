import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  getSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/lib/services/db", () => ({
  createAuditLogInternal: vi.fn(),
}));

vi.mock("@/lib/scheduling/read-one-time-schedules", () => ({
  cancelOneTimeSchedule: vi.fn(),
}));

import { verifyOrganizationMembership } from "@/lib/services/auth";
import { createAuditLogInternal } from "@/lib/services/db";
import { AuthorizationError, NotFoundError, ValidationError } from "@/domain/errors";
import { cancelOneTimeSchedule } from "@/lib/scheduling/read-one-time-schedules";
import { cancelScheduledEmail } from "@/actions/email-messages/cancel-scheduled";

const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedAudit = vi.mocked(createAuditLogInternal);
const mockedCancel = vi.mocked(cancelOneTimeSchedule);

const ORGANIZATION_ID = "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const MESSAGE_ID = "msg_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function membership(role = "admin"): Membership {
  return {
    role,
    userId: "user_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
    user: { name: "E2E Admin" },
  } as unknown as Membership;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedVerifyMembership.mockResolvedValue(membership());
  mockedCancel.mockResolvedValue({ id: MESSAGE_ID, status: "cancelled" } as never);
});

describe("cancelScheduledEmail", () => {
  it("cancels a scheduled email through the shared service and returns its id", async () => {
    const result = await cancelScheduledEmail({
      id: MESSAGE_ID,
      organizationId: ORGANIZATION_ID,
    });

    expect(result).toEqual({ id: MESSAGE_ID });
    expect(mockedCancel).toHaveBeenCalledWith(ORGANIZATION_ID, MESSAGE_ID);
  });

  it("records an audit event for the cancellation", async () => {
    await cancelScheduledEmail({ id: MESSAGE_ID, organizationId: ORGANIZATION_ID });

    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORGANIZATION_ID,
        actorType: "user",
        actorUserId: "user_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
        action: "message.scheduled_cancelled",
        targetType: "email_message",
        targetId: MESSAGE_ID,
        metadata: { previousStatus: "scheduled" },
      }),
    );
  });

  it("does not record an audit event when the cancellation is rejected", async () => {
    mockedCancel.mockRejectedValue(new ValidationError("Only scheduled emails can be cancelled"));

    await expect(
      cancelScheduledEmail({ id: MESSAGE_ID, organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("rejects a missing id before touching the service", async () => {
    await expect(
      cancelScheduledEmail({ id: "", organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(mockedVerifyMembership).not.toHaveBeenCalled();
    expect(mockedCancel).not.toHaveBeenCalled();
  });

  it("rejects a missing organizationId before touching the service", async () => {
    await expect(
      cancelScheduledEmail({ id: MESSAGE_ID, organizationId: "" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(mockedCancel).not.toHaveBeenCalled();
  });

  it("rejects a non-admin member", async () => {
    mockedVerifyMembership.mockResolvedValue(membership("member"));

    await expect(
      cancelScheduledEmail({ id: MESSAGE_ID, organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", statusCode: 403 });

    expect(mockedCancel).not.toHaveBeenCalled();
  });

  it("maps a missing or foreign schedule to 404", async () => {
    mockedCancel.mockRejectedValue(new NotFoundError("Scheduled email"));

    await expect(
      cancelScheduledEmail({ id: MESSAGE_ID, organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
  });

  it("returns 404 when membership cannot be verified", async () => {
    mockedVerifyMembership.mockRejectedValue(new AuthorizationError("Not a member"));

    await expect(
      cancelScheduledEmail({ id: MESSAGE_ID, organizationId: ORGANIZATION_ID }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", statusCode: 404 });
  });
});

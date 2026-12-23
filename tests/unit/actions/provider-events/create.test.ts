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
import { mockDb, membershipWithRole, type DbMock, type DbMockConfig } from "../_db-mock";
import { createProviderEvent } from "@/actions/provider-events/create";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

function installDb(config: DbMockConfig = {}): DbMock {
  const mock = mockDb(config);
  mockedGetDb.mockReturnValue(mock.db);
  return mock;
}

const MESSAGE_ROW = { organizationId: "org_001" };

const CREATED_EVENT = {
  id: "evt_001",
  emailMessageId: "msg_001",
  sendAttemptId: null,
  eventType: "delivered",
  rawPayload: null,
  occurredAt: "2026-09-20T04:00:00.000Z",
  recipient: "",
  providerEventId: "",
  dedupeKey: "v1|attempt:msg_001|type:delivered|recipient:|at:2026-09-20T04:00:00.000Z",
  stateAppliedAt: null,
  fanoutSentAt: null,
  createdAt: "2026-09-20T04:00:01.000Z",
};

describe("createProviderEvent", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("owner"));
    installDb();
  });

  it("creates an event with null optional fields by default", async () => {
    const mock = installDb({
      selectRows: [[MESSAGE_ROW]],
      insertRows: [CREATED_EVENT],
    });

    const result = await createProviderEvent({
      emailMessageId: "msg_001",
      eventType: "delivered",
      occurredAt: "2026-09-20T04:00:00.000Z",
    });

    expect(mockedVerifyMembership).toHaveBeenCalledWith("org_001");
    expect(mock.values).toHaveBeenCalledWith({
      emailMessageId: "msg_001",
      sendAttemptId: null,
      eventType: "delivered",
      rawPayload: null,
      occurredAt: "2026-09-20T04:00:00.000Z",
      recipient: "",
      providerEventId: "",
      dedupeKey: "v1|attempt:msg_001|type:delivered|recipient:|at:2026-09-20T04:00:00.000Z",
    });
    expect(result).toEqual(CREATED_EVENT);
  });

  it("persists the optional attempt id and raw payload when provided", async () => {
    const mock = installDb({
      selectRows: [[MESSAGE_ROW]],
      insertRows: [CREATED_EVENT],
    });

    await createProviderEvent({
      emailMessageId: "msg_001",
      sendAttemptId: "sa_001",
      eventType: "bounced",
      rawPayload: '{"bounce":"hard"}',
      occurredAt: "2026-09-20T04:00:00.000Z",
    });

    expect(mock.values).toHaveBeenCalledWith({
      emailMessageId: "msg_001",
      sendAttemptId: "sa_001",
      eventType: "bounced",
      rawPayload: '{"bounce":"hard"}',
      occurredAt: "2026-09-20T04:00:00.000Z",
      recipient: "",
      providerEventId: "",
      dedupeKey: "v1|attempt:sa_001|type:bounced|recipient:|at:2026-09-20T04:00:00.000Z",
    });
  });

  it("scopes the dedupe key to the recipient and the provider event id", async () => {
    const mock = installDb({
      selectRows: [[MESSAGE_ROW]],
      insertRows: [CREATED_EVENT],
    });

    await createProviderEvent({
      emailMessageId: "msg_001",
      sendAttemptId: "sa_001",
      eventType: "delivered",
      occurredAt: "2026-09-20T04:00:00.000Z",
      recipient: "  Delivered@Example.COM ",
      providerEventId: " sg_event_abc ",
    });

    expect(mock.values).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: "delivered@example.com",
        providerEventId: "sg_event_abc",
        dedupeKey:
          "v1|attempt:sa_001|type:delivered|recipient:delivered@example.com|id:sg_event_abc",
      }),
    );
  });

  it("throws 409 when the same event was already recorded", async () => {
    installDb({ selectRows: [[MESSAGE_ROW]], insertRows: [] });

    await expect(
      createProviderEvent({
        emailMessageId: "msg_001",
        eventType: "delivered",
        occurredAt: "2026-09-20T04:00:00.000Z",
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: "CONFLICT" });
  });

  it("throws 400 when emailMessageId is missing", async () => {
    await expect(
      createProviderEvent({
        emailMessageId: "",
        eventType: "delivered",
        occurredAt: "2026-09-20T04:00:00.000Z",
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when eventType is missing", async () => {
    await expect(
      createProviderEvent({
        emailMessageId: "msg_001",
        eventType: "" as unknown as "delivered",
        occurredAt: "2026-09-20T04:00:00.000Z",
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 400 when occurredAt is missing", async () => {
    await expect(
      createProviderEvent({
        emailMessageId: "msg_001",
        eventType: "delivered",
        occurredAt: "",
      }),
    ).rejects.toMatchObject({ statusCode: 400, code: "VALIDATION_ERROR" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("throws 404 when the email message does not exist", async () => {
    installDb({ selectRows: [[]] });

    await expect(
      createProviderEvent({
        emailMessageId: "msg_ghost",
        eventType: "delivered",
        occurredAt: "2026-09-20T04:00:00.000Z",
      }),
    ).rejects.toMatchObject({ statusCode: 404, code: "NOT_FOUND" });
    expect(mockedVerifyMembership).not.toHaveBeenCalled();
  });

  it("propagates membership failures", async () => {
    installDb({ selectRows: [[MESSAGE_ROW]] });
    mockedVerifyMembership.mockRejectedValue(new Error("no access"));

    await expect(
      createProviderEvent({
        emailMessageId: "msg_001",
        eventType: "delivered",
        occurredAt: "2026-09-20T04:00:00.000Z",
      }),
    ).rejects.toThrow("no access");
  });

  it("allows plain members to record provider events", async () => {
    mockedVerifyMembership.mockResolvedValue(membershipWithRole("member"));
    installDb({
      selectRows: [[MESSAGE_ROW]],
      insertRows: [CREATED_EVENT],
    });

    const result = await createProviderEvent({
      emailMessageId: "msg_001",
      eventType: "delivered",
      occurredAt: "2026-09-20T04:00:00.000Z",
    });

    expect(result).toEqual(CREATED_EVENT);
  });
});

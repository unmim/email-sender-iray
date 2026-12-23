import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/services/db", () => ({
  createAuditLogInternal: vi.fn(),
}));

import { createAuditLogInternal } from "@/lib/services/db";
import { recordApiAudit } from "@/lib/api/audit";

const mockedCreateAuditLog = vi.mocked(createAuditLogInternal);

describe("recordApiAudit", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedCreateAuditLog.mockResolvedValue({} as never);
  });

  it("records the API key as the actor with metadata only", async () => {
    await recordApiAudit({
      organizationId: "org_001",
      apiKeyId: "ak_001",
      action: "schedule.created",
      targetType: "email_message",
      targetId: "msg_001",
      metadata: { recipient_count: 1, status: "scheduled" },
      ipAddress: "203.0.113.10",
      userAgent: "esiray-node/1.0",
    });

    expect(mockedCreateAuditLog).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorType: "api_key",
      actorApiKeyId: "ak_001",
      action: "schedule.created",
      targetType: "email_message",
      targetId: "msg_001",
      metadata: { recipient_count: 1, status: "scheduled" },
      ipAddress: "203.0.113.10",
      userAgent: "esiray-node/1.0",
    });
  });

  it("defaults optional fields to null", async () => {
    await recordApiAudit({
      organizationId: "org_001",
      apiKeyId: "ak_001",
      action: "ai.draft_generated",
    });

    expect(mockedCreateAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        targetType: null,
        targetId: null,
        ipAddress: null,
        userAgent: null,
      }),
    );
  });

  it("does not fail the request when the audit write fails", async () => {
    mockedCreateAuditLog.mockRejectedValue(new Error("D1 unavailable"));

    await expect(
      recordApiAudit({ organizationId: "org_001", apiKeyId: "ak_001", action: "schedule.created" }),
    ).resolves.toBeUndefined();
  });
});

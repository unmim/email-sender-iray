import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn(),
}));

vi.mock("@/lib/services/db", () => ({
  createAuditLogInternal: vi.fn(),
}));

import { headers } from "next/headers";
import { createAuditLogInternal } from "@/lib/services/db";
import { recordAudit } from "@/actions/_lib/audit";

const mockedHeaders = vi.mocked(headers);
const mockedCreateAuditLog = vi.mocked(createAuditLogInternal);

function requestHeaders(values: Record<string, string>): Awaited<ReturnType<typeof headers>> {
  return {
    get: (name: string) => values[name] ?? null,
  } as unknown as Awaited<ReturnType<typeof headers>>;
}

describe("recordAudit", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedHeaders.mockResolvedValue(requestHeaders({}));
    mockedCreateAuditLog.mockResolvedValue({} as never);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes the audit row with the resolved request context", async () => {
    mockedHeaders.mockResolvedValue(
      requestHeaders({
        "cf-connecting-ip": "203.0.113.7",
        "user-agent": "Mozilla/5.0 (ESIray Test)",
      }),
    );

    await recordAudit({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "provider.connected",
      targetType: "email_provider",
      targetId: "ep_001",
      metadata: { providerId: "resend", displayName: "Primary Resend" },
    });

    expect(mockedCreateAuditLog).toHaveBeenCalledWith({
      organizationId: "org_001",
      actorType: "user",
      actorUserId: "user_1",
      action: "provider.connected",
      targetType: "email_provider",
      targetId: "ep_001",
      metadata: { providerId: "resend", displayName: "Primary Resend" },
      ipAddress: "203.0.113.7",
      userAgent: "Mozilla/5.0 (ESIray Test)",
    });
  });

  it("falls back to the first x-forwarded-for hop when cf-connecting-ip is absent", async () => {
    mockedHeaders.mockResolvedValue(
      requestHeaders({ "x-forwarded-for": "198.51.100.2, 10.0.0.1" }),
    );

    await recordAudit({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "api_key.created",
    });

    expect(mockedCreateAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        ipAddress: "198.51.100.2",
        userAgent: null,
      }),
    );
  });

  it("records with null context when headers are unavailable (outside request scope)", async () => {
    mockedHeaders.mockRejectedValue(new Error("Headers was called outside a request scope"));

    await recordAudit({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "provider.updated",
    });

    expect(mockedCreateAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        ipAddress: null,
        userAgent: null,
      }),
    );
  });

  it("defaults targetType, targetId and metadata when omitted", async () => {
    await recordAudit({
      organizationId: "org_001",
      actorUserId: "user_1",
      action: "organization.created",
    });

    expect(mockedCreateAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        targetType: null,
        targetId: null,
        metadata: undefined,
      }),
    );
  });

  it("does not throw when the audit insert fails — the mutation still succeeds", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockedCreateAuditLog.mockRejectedValue(new Error("D1_ERROR: network down"));

    await expect(
      recordAudit({
        organizationId: "org_001",
        actorUserId: "user_1",
        action: "api_key.revoked",
      }),
    ).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      "[audit] failed to record action 'api_key.revoked':",
      "D1_ERROR: network down",
    );
  });
});

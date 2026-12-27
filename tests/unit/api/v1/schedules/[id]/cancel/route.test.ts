import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeStripeSecretKey } from "../../../../../../helpers/fake-keys";

vi.mock("@/lib/api-keys", () => ({
  verifyApiKey: vi.fn(),
  requireScope: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/scheduling/read-one-time-schedules", () => ({
  cancelOneTimeSchedule: vi.fn(),
}));

vi.mock("@/lib/api/audit", () => ({
  recordApiAudit: vi.fn(),
}));

import { POST } from "@/app/api/v1/schedules/[id]/cancel/route";
import { requireScope, verifyApiKey } from "@/lib/api-keys";
import { checkRateLimit } from "@/lib/rate-limit";
import { cancelOneTimeSchedule } from "@/lib/scheduling/read-one-time-schedules";
import { recordApiAudit } from "@/lib/api/audit";
import { AuthorizationError, ValidationError } from "@/domain/errors";

const mockedVerifyApiKey = vi.mocked(verifyApiKey);
const mockedRequireScope = vi.mocked(requireScope);
const mockedCheckRateLimit = vi.mocked(checkRateLimit);
const mockedCancelSchedule = vi.mocked(cancelOneTimeSchedule);
const mockedAudit = vi.mocked(recordApiAudit);

const VERIFIED_KEY = {
  apiKeyId: "ak_test_001",
  organizationId: "org_test_001",
  scopes: ["schedules:write"],
};

function buildRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/v1/schedules/msg_001/cancel", {
    method: "POST",
    headers: { authorization: `Bearer ${fakeStripeSecretKey("v1")}` },
  });
}

describe("POST /api/v1/schedules/:id/cancel", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyApiKey.mockResolvedValue(VERIFIED_KEY);
    mockedRequireScope.mockImplementation((key, scope) => {
      if (!key.scopes.includes(scope)) {
        throw new AuthorizationError(`API key missing required scope: "${scope}"`);
      }
    });
    mockedCheckRateLimit.mockResolvedValue({
      allowed: true,
      limit: 100,
      remaining: 99,
      retryAfterSeconds: 0,
    });
    mockedCancelSchedule.mockResolvedValue({
      id: "msg_001",
      status: "cancelled",
      completed_at: "2026-11-19T12:00:00.000Z",
    } as never);
    mockedAudit.mockResolvedValue(undefined);
  });

  it("cancels a scheduled email and records metadata-only audit information", async () => {
    const response = await POST(buildRequest(), {
      params: Promise.resolve({ id: "msg_001" }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      schedule: { id: "msg_001", status: "cancelled" },
    });
    expect(mockedCancelSchedule).toHaveBeenCalledWith("org_test_001", "msg_001");
    expect(mockedAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_test_001",
        apiKeyId: "ak_test_001",
        action: "schedule.cancelled",
        targetId: "msg_001",
        metadata: { previousStatus: "scheduled", status: "cancelled" },
      }),
    );
  });

  it("returns 400 when the schedule is no longer cancellable", async () => {
    mockedCancelSchedule.mockRejectedValue(
      new ValidationError("Only scheduled emails can be cancelled"),
    );

    const response = await POST(buildRequest(), {
      params: Promise.resolve({ id: "msg_001" }),
    });

    expect(response.status).toBe(400);
    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("returns 403 when the key lacks schedules:write", async () => {
    mockedVerifyApiKey.mockResolvedValue({ ...VERIFIED_KEY, scopes: ["schedules:read"] });

    const response = await POST(buildRequest(), {
      params: Promise.resolve({ id: "msg_001" }),
    });

    expect(response.status).toBe(403);
    expect(mockedCancelSchedule).not.toHaveBeenCalled();
  });
});

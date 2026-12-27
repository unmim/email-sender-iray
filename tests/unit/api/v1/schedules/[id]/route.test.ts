import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeStripeSecretKey } from "../../../../../helpers/fake-keys";

vi.mock("@/lib/api-keys", () => ({
  verifyApiKey: vi.fn(),
  requireScope: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/scheduling/read-one-time-schedules", () => ({
  getOneTimeSchedule: vi.fn(),
}));

import { GET } from "@/app/api/v1/schedules/[id]/route";
import { requireScope, verifyApiKey } from "@/lib/api-keys";
import { checkRateLimit } from "@/lib/rate-limit";
import { getOneTimeSchedule } from "@/lib/scheduling/read-one-time-schedules";
import { AuthorizationError, NotFoundError } from "@/domain/errors";

const mockedVerifyApiKey = vi.mocked(verifyApiKey);
const mockedRequireScope = vi.mocked(requireScope);
const mockedCheckRateLimit = vi.mocked(checkRateLimit);
const mockedGetSchedule = vi.mocked(getOneTimeSchedule);

const VERIFIED_KEY = {
  apiKeyId: "ak_test_001",
  organizationId: "org_test_001",
  scopes: ["schedules:read"],
};

function buildRequest(): NextRequest {
  return new NextRequest("http://localhost:3000/api/v1/schedules/msg_001", {
    headers: { authorization: `Bearer ${fakeStripeSecretKey("v1")}` },
  });
}

describe("GET /api/v1/schedules/:id", () => {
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
  });

  it("returns the schedule for the authenticated organization", async () => {
    mockedGetSchedule.mockResolvedValue({
      id: "msg_001",
      status: "scheduled",
      scheduled_at: "2026-11-20T12:00:00.000Z",
    } as never);

    const response = await GET(buildRequest(), {
      params: Promise.resolve({ id: "msg_001" }),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      schedule: { id: "msg_001", status: "scheduled" },
    });
    expect(mockedGetSchedule).toHaveBeenCalledWith("org_test_001", "msg_001");
  });

  it("returns 404 for a schedule outside the authenticated organization", async () => {
    mockedGetSchedule.mockRejectedValue(new NotFoundError("Scheduled email"));

    const response = await GET(buildRequest(), {
      params: Promise.resolve({ id: "msg_other" }),
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ code: "NOT_FOUND" });
  });

  it("returns 403 when the key lacks schedules:read", async () => {
    mockedVerifyApiKey.mockResolvedValue({ ...VERIFIED_KEY, scopes: ["send"] });

    const response = await GET(buildRequest(), {
      params: Promise.resolve({ id: "msg_001" }),
    });

    expect(response.status).toBe(403);
    expect(mockedGetSchedule).not.toHaveBeenCalled();
  });
});

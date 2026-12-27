import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { fakeStripeSecretKey } from "../../../../helpers/fake-keys";

vi.mock("@/lib/api-keys", () => ({
  verifyApiKey: vi.fn(),
  requireScope: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/scheduling/create-one-time-schedule", () => ({
  createOneTimeSchedule: vi.fn(),
}));

vi.mock("@/lib/scheduling/read-one-time-schedules", () => ({
  listOneTimeSchedules: vi.fn(),
}));

vi.mock("@/lib/api/audit", () => ({
  recordApiAudit: vi.fn(),
}));

vi.mock("@/lib/send-engine", () => ({
  processMessage: vi.fn(),
}));

import { GET, POST } from "@/app/api/v1/schedules/route";
import { requireScope, verifyApiKey } from "@/lib/api-keys";
import { checkRateLimit } from "@/lib/rate-limit";
import { createOneTimeSchedule } from "@/lib/scheduling/create-one-time-schedule";
import { listOneTimeSchedules } from "@/lib/scheduling/read-one-time-schedules";
import { recordApiAudit } from "@/lib/api/audit";
import { processMessage } from "@/lib/send-engine";
import { AuthenticationError, AuthorizationError, PlanLimitError } from "@/domain/errors";
import type { EmailMessage } from "@/lib/db/schema";

const mockedVerifyApiKey = vi.mocked(verifyApiKey);
const mockedRequireScope = vi.mocked(requireScope);
const mockedCheckRateLimit = vi.mocked(checkRateLimit);
const mockedCreateSchedule = vi.mocked(createOneTimeSchedule);
const mockedListSchedules = vi.mocked(listOneTimeSchedules);
const mockedAudit = vi.mocked(recordApiAudit);
const mockedProcessMessage = vi.mocked(processMessage);

const VERIFIED_KEY = {
  apiKeyId: "ak_test_001",
  organizationId: "org_test_001",
  scopes: ["schedules:read", "schedules:write"],
};

const SCHEDULE_MESSAGE: EmailMessage = {
  id: "msg_schedule_001",
  organizationId: "org_test_001",
  apiKeyId: "ak_test_001",
  idempotencyKey: "schedule:v1:invoice-42",
  fromAddress: "sender@example.com",
  replyToAddress: null,
  toAddresses: JSON.stringify(["recipient@example.com"]),
  subject: "Scheduled hello",
  htmlBody: "<p>Hello</p>",
  textBody: null,
  tag: null,
  status: "scheduled",
  scheduledAt: "2026-11-20T12:00:00.000Z",
  scheduleId: null,
  isTest: false,
  emailProviderId: null,
  finalProviderId: null,
  attemptCount: 0,
  totalCostMicros: "0",
  metadata: JSON.stringify({
    __esiray_api_schedule: {
      version: 1,
      fingerprint: "fingerprint",
      idempotencyKey: "invoice-42",
    },
  }),
  createdAt: "2026-11-19T12:00:00.000Z",
  completedAt: null,
};

function buildRequest(body: unknown, url = "http://localhost:3000/api/v1/schedules"): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${fakeStripeSecretKey("v1")}`,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function validBody(): Record<string, unknown> {
  return {
    from: "sender@example.com",
    to: ["recipient@example.com"],
    subject: "Scheduled hello",
    html: "<p>Hello</p>",
    scheduled_at: "2026-11-20T12:00:00.000Z",
    idempotency_key: "invoice-42",
  };
}

describe("/api/v1/schedules", () => {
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
    mockedCreateSchedule.mockResolvedValue({ message: SCHEDULE_MESSAGE, retry: false });
    mockedAudit.mockResolvedValue(undefined);
  });

  it("creates a scheduled email and reports it as scheduled rather than delivered", async () => {
    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(201);
    const body = await response.json();
    expect(body.schedule).toMatchObject({
      id: "msg_schedule_001",
      status: "scheduled",
      scheduled_at: "2026-11-20T12:00:00.000Z",
      idempotency_key: "invoice-42",
    });
    expect(body.schedule.status).not.toBe("delivered");
    expect(body.retry).toBe(false);
    expect(mockedCreateSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_test_001",
        apiKeyId: "ak_test_001",
        idempotencyKey: "invoice-42",
      }),
    );
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("returns 401 when the API key is invalid", async () => {
    mockedVerifyApiKey.mockRejectedValue(new AuthenticationError("Invalid API key"));

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(401);
    expect(mockedCreateSchedule).not.toHaveBeenCalled();
  });

  it("returns the standard rate-limit response without creating a schedule", async () => {
    mockedCheckRateLimit.mockResolvedValue({
      allowed: false,
      limit: 100,
      remaining: 0,
      retryAfterSeconds: 42,
    });

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("42");
    await expect(response.json()).resolves.toMatchObject({ code: "RATE_LIMITED" });
    expect(mockedCreateSchedule).not.toHaveBeenCalled();
  });

  it("returns the standard rate-limit response when listing schedules", async () => {
    mockedCheckRateLimit.mockResolvedValue({
      allowed: false,
      limit: 100,
      remaining: 0,
      retryAfterSeconds: 42,
    });

    const response = await GET(
      new NextRequest("http://localhost:3000/api/v1/schedules", {
        headers: { authorization: `Bearer ${fakeStripeSecretKey("v1")}` },
      }),
    );

    expect(response.status).toBe(429);
    expect(mockedListSchedules).not.toHaveBeenCalled();
  });

  it("returns 403 when the key lacks schedules:write", async () => {
    mockedVerifyApiKey.mockResolvedValue({
      ...VERIFIED_KEY,
      scopes: ["schedules:read"],
    });

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(403);
    expect(mockedCreateSchedule).not.toHaveBeenCalled();
  });

  it("rejects unsupported request fields before creation", async () => {
    const response = await POST(buildRequest({ ...validBody(), recurring: "0 9 * * *" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "Unsupported field: recurring",
      code: "VALIDATION_ERROR",
    });
    expect(mockedCreateSchedule).not.toHaveBeenCalled();
  });

  it("returns the plan-limit error without creating another schedule", async () => {
    mockedCreateSchedule.mockRejectedValue(
      new PlanLimitError(
        "Your plan allows up to 10 pending scheduled emails.",
        "maxPendingScheduledEmails",
      ),
    );

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(402);
    await expect(response.json()).resolves.toMatchObject({
      code: "PLAN_LIMIT_REACHED",
      error: "Your plan allows up to 10 pending scheduled emails.",
    });
  });

  it("replays an idempotent schedule with 200 and no second audit event", async () => {
    mockedCreateSchedule.mockResolvedValue({ message: SCHEDULE_MESSAGE, retry: true });

    const response = await POST(buildRequest(validBody()));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ retry: true });
    expect(mockedAudit).not.toHaveBeenCalled();
  });

  it("lists the organization's schedules with pagination and filters", async () => {
    mockedListSchedules.mockResolvedValue({
      schedules: [
        {
          id: "msg_schedule_001",
          status: "scheduled",
          scheduled_at: "2026-11-20T12:00:00.000Z",
        },
      ] as never,
      pagination: { limit: 10, offset: 0, count: 1, hasMore: false },
    });

    const response = await GET(
      buildRequest(
        undefined,
        "http://localhost:3000/api/v1/schedules?status=scheduled&limit=10&offset=0",
      ),
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      pagination: { limit: 10, offset: 0, count: 1, hasMore: false },
    });
    expect(mockedListSchedules).toHaveBeenCalledWith("org_test_001", {
      status: "scheduled",
      scheduledAfter: undefined,
      scheduledBefore: undefined,
      limit: 10,
      offset: 0,
    });
  });

  it("rejects an unsupported status filter", async () => {
    const response = await GET(
      buildRequest(undefined, "http://localhost:3000/api/v1/schedules?status=unknown"),
    );

    expect(response.status).toBe(400);
    expect(mockedListSchedules).not.toHaveBeenCalled();
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

vi.mock("@/actions/_lib/audit", () => ({
  recordAudit: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(),
}));

vi.mock("@/lib/services/db", () => ({
  createEmailMessageInternal: vi.fn(),
}));

vi.mock("@/lib/send-engine", () => ({
  processMessage: vi.fn(),
}));

vi.mock("@/lib/scheduling/create-one-time-schedule", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scheduling/create-one-time-schedule")>()),
  createOneTimeSchedule: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { checkRateLimit } from "@/lib/rate-limit";
import { createEmailMessageInternal } from "@/lib/services/db";
import { processMessage } from "@/lib/send-engine";
import { createOneTimeSchedule } from "@/lib/scheduling/create-one-time-schedule";
import { PlanLimitError } from "@/domain/errors";
import { sendDashboardEmail } from "@/actions/email-messages/send";
import { SYSTEM_DEFAULT_TEMPLATE_ID } from "@/lib/email-templates";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedRateLimit = vi.mocked(checkRateLimit);
const mockedCreateMessage = vi.mocked(createEmailMessageInternal);
const mockedProcessMessage = vi.mocked(processMessage);
const mockedCreateSchedule = vi.mocked(createOneTimeSchedule);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

function adminMembership(): Membership {
  return {
    role: "owner",
    userId: "user_1",
    user: { name: "Admin User" },
  } as unknown as Membership;
}

const BASE_INPUT = {
  organizationId: "org_001",
  fromAddress: "sender@acme.dev",
  toAddresses: ["recipient@example.com"],
  subject: "Hello",
  htmlBody: "<p>Hello</p>",
};

function mockSendDb(options: {
  provider?: Record<string, unknown> | null;
  template?: Record<string, unknown> | null;
  orgName?: string;
}) {
  const queue: Record<string, unknown>[][] = [];
  if (options.provider !== undefined) {
    queue.push(options.provider ? [options.provider] : []);
  }
  if (options.template !== undefined) {
    queue.push(options.template ? [options.template] : []);
  }
  const limit = vi.fn(async () => {
    const next = queue.shift();
    return next ?? [{ name: options.orgName ?? "Acme Corp" }];
  });
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit,
  } as unknown as ReturnType<typeof getDb>);
}

describe("sendDashboardEmail", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(adminMembership());
    mockedRecordAudit.mockResolvedValue(undefined);
    mockedRateLimit.mockResolvedValue({
      allowed: true,
      limit: 100,
      remaining: 99,
      retryAfterSeconds: 0,
    });
    mockedCreateMessage.mockResolvedValue({ id: "msg_001" } as never);
    mockedCreateSchedule.mockResolvedValue({
      message: { id: "msg_001" } as never,
      retry: false,
    });
    mockedProcessMessage.mockResolvedValue({
      status: "delivered",
      providerSlug: "resend",
      providerMessageId: "re_123",
      costMicros: "400",
      latencyMs: 120,
    });
    mockSendDb({});
  });

  it("wraps the composed body in the system default template", async () => {
    const result = await sendDashboardEmail(BASE_INPUT);

    expect(result).toMatchObject({
      messageId: "msg_001",
      status: "delivered",
      providerSlug: "resend",
      templateId: SYSTEM_DEFAULT_TEMPLATE_ID,
    });
    const created = mockedCreateMessage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(String(created.htmlBody)).toContain("<p>Hello</p>");
    expect(String(created.htmlBody)).toContain("Acme Corp");
    expect(String(created.htmlBody)).not.toContain("{{");
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "message.sent", targetId: "msg_001" }),
    );
  });

  it("uses the selected custom template after verifying ownership", async () => {
    mockSendDb({
      template: {
        id: "tpl_001",
        organizationId: "org_001",
        name: "Welcome",
        subject: null,
        htmlBody: "<h1>{{company}}</h1>{{content}}",
        textBody: null,
      },
    });

    const result = await sendDashboardEmail({ ...BASE_INPUT, templateId: "tpl_001" });

    expect(result.templateId).toBe("tpl_001");
    const created = mockedCreateMessage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(String(created.htmlBody)).toContain("<h1>Acme Corp</h1>");
    expect(String(created.htmlBody)).toContain("<p>Hello</p>");
  });

  it("falls back to the default template for deleted or foreign template ids", async () => {
    mockSendDb({ template: null });

    const result = await sendDashboardEmail({ ...BASE_INPUT, templateId: "tpl_gone" });

    expect(result.templateId).toBe(SYSTEM_DEFAULT_TEMPLATE_ID);
  });

  it("sends the caller's subject unchanged when the template has its own default subject", async () => {
    mockSendDb({
      template: {
        id: "tpl_001",
        organizationId: "org_001",
        name: "Welcome",
        subject: "Template default subject",
        htmlBody: "<h1>{{company}}</h1>{{content}}",
        textBody: null,
      },
    });

    const result = await sendDashboardEmail({ ...BASE_INPUT, subject: "Caller subject" });

    expect(result).toMatchObject({ messageId: "msg_001", status: "delivered" });
    const created = mockedCreateMessage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(created.subject).toBe("Caller subject");
  });

  it("rejects an empty subject instead of applying the template's default subject", async () => {
    mockSendDb({
      template: {
        id: "tpl_001",
        organizationId: "org_001",
        name: "Welcome",
        subject: "Template default subject",
        htmlBody: "<h1>{{company}}</h1>{{content}}",
        textBody: null,
      },
    });

    await expect(sendDashboardEmail({ ...BASE_INPUT, subject: "" })).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      statusCode: 400,
    });
    expect(mockedCreateMessage).not.toHaveBeenCalled();
  });

  it("substitutes variables inside the composed body", async () => {
    await sendDashboardEmail({
      ...BASE_INPUT,
      htmlBody: "<p>Hello from {{company}}, {{name}} ({{email}})</p>",
    });

    const created = mockedCreateMessage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(String(created.htmlBody)).toContain(
      "Hello from Acme Corp, Admin User (sender@acme.dev)",
    );
    expect(String(created.htmlBody)).not.toContain("{{");
  });

  it("rejects unknown variables in the composed body", async () => {
    await expect(
      sendDashboardEmail({ ...BASE_INPUT, htmlBody: "<p>{{tracking_id}}</p>" }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mockedCreateMessage).not.toHaveBeenCalled();
  });

  it("puts a plain-text-only body into the HTML part so the email is not empty", async () => {
    await sendDashboardEmail({
      ...BASE_INPUT,
      htmlBody: undefined,
      textBody: "Hello Ada,\n\nYour delivery is scheduled for Friday.\n\nBest regards,",
    });

    const created = mockedCreateMessage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(String(created.htmlBody)).toContain("Hello Ada,");
    expect(String(created.htmlBody)).toContain("Your delivery is scheduled for Friday.");
    expect(String(created.htmlBody)).toMatch(/<br/);
    expect(String(created.textBody)).toContain("Hello Ada,");
  });

  it("keeps markup in a plain-text-only body inert", async () => {
    await sendDashboardEmail({
      ...BASE_INPUT,
      htmlBody: undefined,
      textBody: "Watch out: <script>alert(1)</script>",
    });

    const created = mockedCreateMessage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(String(created.htmlBody)).not.toContain("<script>");
    expect(String(created.htmlBody)).toContain("Watch out:");
  });

  it("mirrors an HTML-only body into the plain-text part", async () => {
    await sendDashboardEmail({
      ...BASE_INPUT,
      htmlBody: "<p>Hello</p><p>Your delivery is scheduled for Friday.</p>",
      textBody: undefined,
    });

    const created = mockedCreateMessage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(String(created.textBody)).toContain("Hello");
    expect(String(created.textBody)).toContain("Your delivery is scheduled for Friday.");
    expect(String(created.textBody)).not.toContain("<p>");
  });

  it("sanitizes malicious composed HTML before storing", async () => {
    await sendDashboardEmail({
      ...BASE_INPUT,
      htmlBody: '<p>Hello</p><script>alert(1)</script><a href="javascript:alert(1)">x</a>',
    });

    const created = mockedCreateMessage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(String(created.htmlBody)).not.toContain("<script>");
    expect(String(created.htmlBody)).not.toContain("javascript:");
    expect(String(created.htmlBody)).toContain("<p>Hello</p>");
  });

  it("forces an explicitly selected provider after verifying ownership", async () => {
    mockSendDb({
      provider: { id: "ep_001", isEnabled: true },
    });

    await sendDashboardEmail({ ...BASE_INPUT, emailProviderId: "ep_001" });

    expect(mockedProcessMessage).toHaveBeenCalledWith("msg_001", {
      forceProviderId: "ep_001",
    });
  });

  it("persists the selected provider on the message so a later send honors it", async () => {
    mockSendDb({
      provider: { id: "ep_001", isEnabled: true },
    });

    await sendDashboardEmail({ ...BASE_INPUT, emailProviderId: "ep_001" });

    const created = mockedCreateMessage.mock.calls[0]?.[0] as unknown as Record<string, unknown>;
    expect(created.emailProviderId).toBe("ep_001");
  });

  it("delegates the selected provider and scheduled instant to the shared scheduling service", async () => {
    const scheduledAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    await sendDashboardEmail({ ...BASE_INPUT, emailProviderId: "ep_001", scheduledAt });

    expect(mockedCreateSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        emailProviderId: "ep_001",
        scheduledAt,
      }),
    );
    expect(mockedCreateMessage).not.toHaveBeenCalled();
  });

  it("rejects unknown or foreign providers with 404", async () => {
    mockSendDb({ provider: null });

    await expect(
      sendDashboardEmail({ ...BASE_INPUT, emailProviderId: "ep_other" }),
    ).rejects.toMatchObject({ statusCode: 404 });
  });

  it("rejects disabled providers with a clear error", async () => {
    mockSendDb({ provider: { id: "ep_001", isEnabled: false } });

    await expect(
      sendDashboardEmail({ ...BASE_INPUT, emailProviderId: "ep_001" }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue({ role: "member" } as unknown as Membership);

    await expect(sendDashboardEmail(BASE_INPUT)).rejects.toMatchObject({ statusCode: 403 });
  });

  it("enforces the dashboard send rate limit", async () => {
    mockedRateLimit.mockResolvedValue({
      allowed: false,
      limit: 100,
      remaining: 0,
      retryAfterSeconds: 42,
    });

    await expect(sendDashboardEmail(BASE_INPUT)).rejects.toMatchObject({ statusCode: 429 });
    expect(mockedCreateMessage).not.toHaveBeenCalled();
  });

  it("validates recipients and requires a body", async () => {
    await expect(sendDashboardEmail({ ...BASE_INPUT, toAddresses: [] })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      sendDashboardEmail({ ...BASE_INPUT, toAddresses: ["not-an-email"] }),
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      sendDashboardEmail({ ...BASE_INPUT, htmlBody: undefined, textBody: undefined }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("surfaces engine failures with per-provider details", async () => {
    mockedProcessMessage.mockResolvedValue({
      status: "all_providers_failed",
      error: "All providers failed",
      failures: [
        {
          providerId: "ep_001",
          providerName: "Resend",
          providerSlug: "resend",
          errorCode: "HTTP_401",
          errorMessage: "HTTP 401: bad key",
        },
      ],
    });

    const result = await sendDashboardEmail(BASE_INPUT);

    expect(result.status).toBe("all_providers_failed");
    expect(result.error).toBe("All providers failed");
    expect(result.failures).toEqual([
      {
        provider: "resend",
        providerName: "Resend",
        errorCode: "HTTP_401",
        errorMessage: "HTTP 401: bad key",
      },
    ]);
  });

  describe("shared scheduling service", () => {
    const futureDate = (): string => new Date(Date.now() + 60 * 60 * 1000).toISOString();

    it("creates a scheduled message without invoking the immediate send engine", async () => {
      const scheduledAt = futureDate();

      const result = await sendDashboardEmail({ ...BASE_INPUT, scheduledAt });

      expect(result).toMatchObject({ messageId: "msg_001", status: "scheduled" });
      expect(mockedCreateSchedule).toHaveBeenCalledTimes(1);
      expect(mockedProcessMessage).not.toHaveBeenCalled();
    });

    it("maps a pending-slot plan limit without losing its limit key", async () => {
      mockedCreateSchedule.mockRejectedValue(
        new PlanLimitError(
          "Your plan allows up to 10 pending scheduled emails.",
          "maxPendingScheduledEmails",
        ),
      );

      await expect(
        sendDashboardEmail({ ...BASE_INPUT, scheduledAt: futureDate() }),
      ).rejects.toMatchObject({
        statusCode: 402,
        code: "PLAN_LIMIT_REACHED",
        limitKey: "maxPendingScheduledEmails",
      });
    });

    it("maps a schedule-horizon plan limit without losing its limit key", async () => {
      mockedCreateSchedule.mockRejectedValue(
        new PlanLimitError(
          "Your plan allows scheduling up to 14 days in advance.",
          "maxScheduleHorizonDays",
        ),
      );

      await expect(
        sendDashboardEmail({ ...BASE_INPUT, scheduledAt: futureDate() }),
      ).rejects.toMatchObject({
        statusCode: 402,
        code: "PLAN_LIMIT_REACHED",
        limitKey: "maxScheduleHorizonDays",
      });
    });

    it("does not use the scheduling service for immediate sends", async () => {
      await sendDashboardEmail(BASE_INPUT);

      expect(mockedCreateSchedule).not.toHaveBeenCalled();
      expect(mockedProcessMessage).toHaveBeenCalledTimes(1);
    });

    it("passes the requested instant to the shared service for canonicalization", async () => {
      await sendDashboardEmail({
        ...BASE_INPUT,
        scheduledAt: "2026-11-05T14:30:00+02:00",
      });

      expect(mockedCreateSchedule).toHaveBeenCalledWith(
        expect.objectContaining({ scheduledAt: "2026-11-05T14:30:00+02:00" }),
      );
    });
  });
});

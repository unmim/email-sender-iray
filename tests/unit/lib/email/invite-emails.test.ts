import { describe, it, expect, vi, beforeEach } from "vitest";

const { sendMock, capabilityMock } = vi.hoisted(() => ({
  sendMock: vi.fn(),
  capabilityMock: vi.fn(),
}));

vi.mock("@/lib/email/delivery", () => ({ sendTransactionalEmail: sendMock }));
vi.mock("@/lib/email/config", () => ({ getEmailDeliveryCapability: capabilityMock }));

import {
  buildOrganizationInviteEmail,
  deliverOrganizationInviteEmail,
} from "@/lib/email/invite-emails";

const CONTENT = {
  url: "https://esiray.test/invite/abc123",
  organizationName: "Acme Inc",
  inviterName: "Ada",
  role: "member",
};

function capability(overrides: Record<string, unknown> = {}) {
  return {
    configured: true,
    enabled: true,
    provider: "cloudflare-email-service",
    sender: "security@mail.esiray.app",
    reason: null,
    issues: [],
    ...overrides,
  };
}

describe("buildOrganizationInviteEmail", () => {
  it("names the organization, the inviter and the role", () => {
    const email = buildOrganizationInviteEmail(CONTENT);

    expect(email.subject).toBe("Join Acme Inc on ESIray");
    expect(email.text).toContain("Ada invited you to join Acme Inc on ESIray as a member.");
    expect(email.text).toContain(CONTENT.url);
    expect(email.html).toContain("Accept invitation");
    expect(email.html).toContain(CONTENT.url);
  });

  it("describes an admin invitation as an admin role", () => {
    const email = buildOrganizationInviteEmail({ ...CONTENT, role: "admin" });

    expect(email.text).toContain("as an admin.");
  });

  it("escapes html metacharacters in the organization name", () => {
    const email = buildOrganizationInviteEmail({
      ...CONTENT,
      organizationName: 'Acme <script>"x"</script>',
    });

    const escapedScript = `&${"lt;"}script&${"gt;"}`;
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain(escapedScript);
  });

  it("states that the invitation expires and can be used once", () => {
    const email = buildOrganizationInviteEmail(CONTENT);

    expect(email.text).toContain("expires in 7 days and can be used once");
  });
});

describe("deliverOrganizationInviteEmail", () => {
  beforeEach(() => {
    sendMock.mockReset();
    sendMock.mockResolvedValue({ status: "sent", providerMessageId: "msg_1" });
    capabilityMock.mockReset();
    capabilityMock.mockReturnValue(capability());
  });

  it("sends the built message to the invited address", async () => {
    const result = await deliverOrganizationInviteEmail("new@example.com", CONTENT);

    expect(sendMock).toHaveBeenCalledWith({
      to: "new@example.com",
      ...buildOrganizationInviteEmail(CONTENT),
    });
    expect(result).toEqual({ status: "sent", providerMessageId: "msg_1" });
  });

  it("does not attempt delivery while the capability is disabled", async () => {
    capabilityMock.mockReturnValue(
      capability({
        configured: false,
        enabled: false,
        provider: null,
        reason: "binding-not-configured",
      }),
    );

    const result = await deliverOrganizationInviteEmail("new@example.com", CONTENT);

    expect(sendMock).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "unavailable", reason: "binding-not-configured" });
  });

  it("does not attempt delivery while the operator switch is off", async () => {
    capabilityMock.mockReturnValue(capability({ enabled: false, reason: "delivery-disabled" }));

    const result = await deliverOrganizationInviteEmail("new@example.com", CONTENT);

    expect(sendMock).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "unavailable", reason: "delivery-disabled" });
  });
});

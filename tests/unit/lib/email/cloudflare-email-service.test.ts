import { describe, it, expect, vi } from "vitest";
import {
  sendViaCloudflareEmailService,
  type CloudflareEmailSender,
} from "@/lib/email/cloudflare-email-service";
import type { TransactionalEmail } from "@/lib/email/types";

const MESSAGE: TransactionalEmail = {
  to: "customer@esiray.test",
  subject: "Verify your ESIray email address",
  text: "Confirm your address",
  html: "<p>Confirm your address</p>",
};

function createTransport(overrides: Partial<CloudflareEmailSender> = {}): {
  transport: CloudflareEmailSender;
  send: ReturnType<typeof vi.fn>;
} {
  const send = vi.fn(async () => ({ messageId: "msg_123" }));
  return {
    transport: {
      binding: { send },
      sender: "security@mail.esiray.app",
      replyTo: null,
      ...overrides,
    },
    send,
  };
}

describe("sendViaCloudflareEmailService", () => {
  it("sends the message through the binding and returns the provider id", async () => {
    const { transport, send } = createTransport();

    const result = await sendViaCloudflareEmailService(transport, {
      ...MESSAGE,
      to: "  customer@esiray.test  ",
    });

    expect(send).toHaveBeenCalledWith({
      to: "customer@esiray.test",
      from: "security@mail.esiray.app",
      subject: MESSAGE.subject,
      text: MESSAGE.text,
      html: MESSAGE.html,
    });
    expect(result).toEqual({ status: "sent", providerMessageId: "msg_123" });
  });

  it("includes the reply-to address when configured", async () => {
    const { transport, send } = createTransport({ replyTo: "support@mail.esiray.app" });

    await sendViaCloudflareEmailService(transport, MESSAGE);

    expect(send.mock.calls[0]?.[0]).toMatchObject({ replyTo: "support@mail.esiray.app" });
  });

  it("returns a null provider id when the binding omits one", async () => {
    const { transport } = createTransport();
    transport.binding.send = vi.fn(async () => ({}));

    await expect(sendViaCloudflareEmailService(transport, MESSAGE)).resolves.toEqual({
      status: "sent",
      providerMessageId: null,
    });
  });

  it("rejects an invalid recipient without calling the binding", async () => {
    const { transport, send } = createTransport();

    const result = await sendViaCloudflareEmailService(transport, { ...MESSAGE, to: "nope" });

    expect(result).toEqual({ status: "failed", code: "invalid-recipient" });
    expect(send).not.toHaveBeenCalled();
  });

  it("rejects a blank subject", async () => {
    const { transport } = createTransport();

    await expect(
      sendViaCloudflareEmailService(transport, { ...MESSAGE, subject: "   " }),
    ).resolves.toEqual({ status: "failed", code: "missing-subject" });
  });

  it("rejects an oversized subject", async () => {
    const { transport } = createTransport();

    await expect(
      sendViaCloudflareEmailService(transport, { ...MESSAGE, subject: "x".repeat(999) }),
    ).resolves.toEqual({ status: "failed", code: "subject-too-long" });
  });

  it("rejects a message without a body", async () => {
    const { transport } = createTransport();

    await expect(
      sendViaCloudflareEmailService(transport, { ...MESSAGE, text: "", html: "" }),
    ).resolves.toEqual({ status: "failed", code: "missing-body" });
  });

  it("maps a provider error code without leaking the upstream message", async () => {
    const { transport, send } = createTransport();
    send.mockRejectedValueOnce(
      Object.assign(new Error("550 recipient blocked: secret@esiray.test"), {
        code: "E_RECIPIENT",
      }),
    );

    await expect(sendViaCloudflareEmailService(transport, MESSAGE)).resolves.toEqual({
      status: "failed",
      code: "E_RECIPIENT",
    });
  });

  it("uses a stable code for untyped errors", async () => {
    const { transport, send } = createTransport();
    send.mockRejectedValueOnce("boom");

    await expect(sendViaCloudflareEmailService(transport, MESSAGE)).resolves.toEqual({
      status: "failed",
      code: "unknown-delivery-error",
    });
  });
});

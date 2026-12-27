import { describe, it, expect, vi, beforeEach } from "vitest";
import { env } from "cloudflare:workers";
import { buildOutboundPayload, publishEmailEvent } from "@/lib/webhooks/fan-out";
import { sha256Hex } from "@/lib/crypto";
import type { OutboundEventInput } from "@/lib/webhooks/dispatch";

const testEnv = env as unknown as Record<string, unknown>;

const INPUT: OutboundEventInput = {
  eventType: "delivered",
  occurredAt: "2026-09-24T10:30:00.000Z",
  organizationId: "org_001",
  emailMessageId: "msg_001",
  sendAttemptId: "attempt_001",
  provider: "resend",
  providerMessageId: "pm_001",
  recipient: "user@example.com",
};

describe("buildOutboundPayload", () => {
  it("maps input fields into the customer-facing payload", async () => {
    const payload = await buildOutboundPayload(INPUT);

    expect(payload.type).toBe("delivered");
    expect(payload.createdAt).toBe("2026-09-24T10:30:00.000Z");
    expect(payload.data).toEqual({
      organizationId: "org_001",
      emailMessageId: "msg_001",
      sendAttemptId: "attempt_001",
      provider: "resend",
      providerMessageId: "pm_001",
      recipient: "user@example.com",
    });
    expect(payload.id).toMatch(/^[0-9a-f]{64}$/);
  });

  it("defaults a missing recipient to an empty string", async () => {
    const payload = await buildOutboundPayload({ ...INPUT, recipient: undefined });
    expect(payload.data.recipient).toBe("");
  });

  it("produces a stable id for identical inputs and a different id per event", async () => {
    const first = await buildOutboundPayload(INPUT);
    const again = await buildOutboundPayload(INPUT);
    const other = await buildOutboundPayload({
      ...INPUT,
      eventType: "bounced",
    });

    expect(again.id).toBe(first.id);
    expect(other.id).not.toBe(first.id);
  });

  it("no longer uses the pre-0023 id formula, which omitted the recipient", async () => {
    const pre0023Id = await sha256Hex(
      ["resend", "attempt_001", "pm_001", "delivered", "2026-09-24T10:30:00.000Z"].join("."),
    );

    const payload = await buildOutboundPayload(INPUT);

    expect(payload.id).not.toBe(pre0023Id);
    expect(payload.id).toBe(
      await sha256Hex(
        [
          "resend",
          "attempt_001",
          "pm_001",
          "delivered",
          "2026-09-24T10:30:00.000Z",
          "user@example.com",
        ].join("."),
      ),
    );
  });
});

describe("publishEmailEvent", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    delete testEnv.WEBHOOK_EVENTS;
  });

  it("sends the payload to the WEBHOOK_EVENTS queue and reports success", async () => {
    const send = vi.fn().mockResolvedValue(undefined);
    testEnv.WEBHOOK_EVENTS = { send };
    const payload = await buildOutboundPayload(INPUT);

    await expect(publishEmailEvent(payload)).resolves.toBe(true);
    expect(send).toHaveBeenCalledWith({ payload });
  });

  it("reports false when the queue binding is not configured", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const payload = await buildOutboundPayload(INPUT);

    await expect(publishEmailEvent(payload)).resolves.toBe(false);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it("swallows enqueue failures so inbound processing can continue", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    testEnv.WEBHOOK_EVENTS = {
      send: vi.fn().mockRejectedValue(new Error("queue down")),
    };
    const payload = await buildOutboundPayload(INPUT);

    await expect(publishEmailEvent(payload)).resolves.toBe(false);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

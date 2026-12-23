import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { env } from "cloudflare:workers";
import { getEmailDeliveryCapability, readEmailConfig } from "@/lib/email/config";

const testEnv = env as unknown as Record<string, unknown>;

const BINDING = { send: vi.fn(async () => ({ messageId: "msg_1" })) };

function resetAmbientEnv(): void {
  for (const key of Object.keys(testEnv)) delete testEnv[key];
}

describe("readEmailConfig", () => {
  beforeEach(resetAmbientEnv);
  afterEach(() => {
    vi.unstubAllEnvs();
    resetAmbientEnv();
  });

  it("reports a missing binding as unavailable", () => {
    const config = readEmailConfig({ EMAIL_FROM: "security@mail.esiray.app" });

    expect(config.binding).toBeNull();
    expect(config.capability).toEqual({
      configured: false,
      enabled: false,
      provider: null,
      sender: "security@mail.esiray.app",
      reason: "binding-not-configured",
      issues: [
        "The EMAIL send_email binding is not configured on this Worker, so transactional email cannot be sent.",
      ],
    });
  });

  it("reports a missing sender as unavailable", () => {
    const config = readEmailConfig({ EMAIL: BINDING });

    expect(config.capability.enabled).toBe(false);
    expect(config.capability.configured).toBe(false);
    expect(config.capability.reason).toBe("sender-not-configured");
    expect(config.capability.issues).toEqual([
      "EMAIL_FROM is not set, so verification and password-reset emails cannot be sent.",
    ]);
  });

  it("is available when a binding and sender are configured", () => {
    const config = readEmailConfig({
      EMAIL: BINDING,
      EMAIL_FROM: "  security@mail.esiray.app  ",
      EMAIL_REPLY_TO: " support@mail.esiray.app ",
    });

    expect(config.capability).toEqual({
      configured: true,
      enabled: true,
      provider: "cloudflare-email-service",
      sender: "security@mail.esiray.app",
      reason: null,
      issues: [],
    });
    expect(config.sender).toBe("security@mail.esiray.app");
    expect(config.replyTo).toBe("support@mail.esiray.app");
    expect(config.binding).toBe(BINDING);
  });

  it("rejects a workers.dev sender because it is not an onboarded domain", () => {
    const config = readEmailConfig({
      EMAIL: BINDING,
      EMAIL_FROM: "security@esiray.workers.dev",
    });

    expect(config.capability.enabled).toBe(false);
    expect(config.capability.configured).toBe(false);
    expect(config.capability.reason).toBe("sender-not-configured");
    expect(config.capability.issues).toEqual([
      "EMAIL_FROM uses a workers.dev address, but Cloudflare Email Service only sends from an onboarded domain.",
    ]);
  });

  it("rejects a malformed sender address", () => {
    const config = readEmailConfig({ EMAIL: BINDING, EMAIL_FROM: "not-an-address" });

    expect(config.capability.reason).toBe("sender-not-configured");
    expect(config.capability.issues).toEqual(["EMAIL_FROM is not a valid email address."]);
  });

  it("stays unavailable when delivery is explicitly disabled", () => {
    const config = readEmailConfig({
      EMAIL: BINDING,
      EMAIL_FROM: "security@mail.esiray.app",
      EMAIL_DELIVERY_DISABLED: "YES",
    });

    expect(config.capability.configured).toBe(true);
    expect(config.capability.enabled).toBe(false);
    expect(config.capability.reason).toBe("delivery-disabled");
    expect(config.capability.issues).toContain(
      "Email delivery is disabled by EMAIL_DELIVERY_DISABLED.",
    );
  });

  it("treats falsey disable flags as enabled", () => {
    const config = readEmailConfig({
      EMAIL: BINDING,
      EMAIL_FROM: "security@mail.esiray.app",
      EMAIL_DELIVERY_DISABLED: "0",
    });

    expect(config.capability.enabled).toBe(true);
  });

  it("reports the setup problem before the kill switch when both are wrong", () => {
    const config = readEmailConfig({ EMAIL_DELIVERY_DISABLED: "true" });

    expect(config.capability.reason).toBe("binding-not-configured");
    expect(config.capability.issues).toContain(
      "Email delivery is disabled by EMAIL_DELIVERY_DISABLED.",
    );
  });

  it("falls back to the process environment", () => {
    vi.stubEnv("EMAIL_FROM", "ops@mail.esiray.app");
    vi.stubEnv("EMAIL_REPLY_TO", "");

    const config = readEmailConfig({});

    expect(config.sender).toBe("ops@mail.esiray.app");
    expect(config.replyTo).toBeNull();
  });
});

describe("getEmailDeliveryCapability", () => {
  beforeEach(resetAmbientEnv);
  afterEach(() => {
    vi.unstubAllEnvs();
    resetAmbientEnv();
  });

  it("reads the ambient Worker environment", () => {
    testEnv.EMAIL = BINDING;
    testEnv.EMAIL_FROM = "security@mail.esiray.app";

    expect(getEmailDeliveryCapability()).toEqual({
      configured: true,
      enabled: true,
      provider: "cloudflare-email-service",
      sender: "security@mail.esiray.app",
      reason: null,
      issues: [],
    });
  });

  it("ignores a binding without a send function", () => {
    testEnv.EMAIL = { send: "not-a-function" };

    expect(getEmailDeliveryCapability().reason).toBe("binding-not-configured");
  });
});

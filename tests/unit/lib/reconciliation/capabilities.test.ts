import { describe, it, expect } from "vitest";
import { getReconciliationCapabilities } from "@/lib/reconciliation/capabilities";

describe("getReconciliationCapabilities", () => {
  it("marks Resend as the only provider with both recovery mechanisms", () => {
    const capabilities = getReconciliationCapabilities("resend");

    expect(capabilities.idempotentReissue).toBe(true);
    expect(capabilities.statusProbe).toBe(true);
    expect(capabilities.idempotencyKeyTtlHours).toBe(24);
  });

  it("leaves every other connected provider to the operator", () => {
    const slugs = [
      "brevo",
      "smtp2go",
      "amazon-ses",
      "postmark",
      "mailgun",
      "sendgrid",
      "mailjet",
      "sparkpost",
      "mandrill",
    ];

    for (const slug of slugs) {
      const capabilities = getReconciliationCapabilities(slug);
      expect(capabilities.idempotentReissue).toBe(false);
      expect(capabilities.statusProbe).toBe(false);
      expect(capabilities.idempotencyKeyTtlHours).toBeNull();
    }
  });

  it("treats unknown provider slugs as operator-only", () => {
    const capabilities = getReconciliationCapabilities("not-a-provider");

    expect(capabilities.idempotentReissue).toBe(false);
    expect(capabilities.statusProbe).toBe(false);
    expect(capabilities.idempotencyKeyTtlHours).toBeNull();
  });
});

import { describe, it, expect } from "vitest";
import { getAdapter, hasAdapter, getSupportedProviders, hasWebhookReceiver } from "@/lib/providers";
import { ResendAdapter } from "@/lib/providers/resend";
import { BrevoAdapter } from "@/lib/providers/brevo";
import { Smtp2GoAdapter } from "@/lib/providers/smtp2go";
import { AmazonSesAdapter } from "@/lib/providers/amazon-ses";
import { PostmarkAdapter } from "@/lib/providers/postmark";
import { MailgunAdapter } from "@/lib/providers/mailgun";
import { SendGridAdapter } from "@/lib/providers/sendgrid";
import { MailjetAdapter } from "@/lib/providers/mailjet";
import { SparkPostAdapter } from "@/lib/providers/sparkpost";
import { MandrillAdapter } from "@/lib/providers/mandrill";

describe("provider adapter registry", () => {
  it("returns the adapter instance for each supported provider slug", () => {
    expect(getAdapter("resend")).toBeInstanceOf(ResendAdapter);
    expect(getAdapter("brevo")).toBeInstanceOf(BrevoAdapter);
    expect(getAdapter("smtp2go")).toBeInstanceOf(Smtp2GoAdapter);
    expect(getAdapter("amazon-ses")).toBeInstanceOf(AmazonSesAdapter);
    expect(getAdapter("postmark")).toBeInstanceOf(PostmarkAdapter);
    expect(getAdapter("mailgun")).toBeInstanceOf(MailgunAdapter);
    expect(getAdapter("sendgrid")).toBeInstanceOf(SendGridAdapter);
    expect(getAdapter("mailjet")).toBeInstanceOf(MailjetAdapter);
    expect(getAdapter("sparkpost")).toBeInstanceOf(SparkPostAdapter);
    expect(getAdapter("mandrill")).toBeInstanceOf(MandrillAdapter);
  });

  it("returns null for unknown slugs", () => {
    expect(getAdapter("unknown-provider")).toBeNull();
    expect(getAdapter("")).toBeNull();
  });

  it("reports which providers have implemented adapters", () => {
    for (const slug of [
      "resend",
      "brevo",
      "smtp2go",
      "amazon-ses",
      "postmark",
      "mailgun",
      "sendgrid",
      "mailjet",
      "sparkpost",
      "mandrill",
    ]) {
      expect(hasAdapter(slug)).toBe(true);
    }
    expect(hasAdapter("unknown-provider")).toBe(false);
  });

  it("lists all supported provider slugs", () => {
    expect(getSupportedProviders()).toEqual(
      expect.arrayContaining([
        "resend",
        "brevo",
        "smtp2go",
        "amazon-ses",
        "postmark",
        "mailgun",
        "sendgrid",
        "mailjet",
        "sparkpost",
        "mandrill",
      ]),
    );
    expect(getSupportedProviders()).toHaveLength(10);
  });

  it("exposes matching slug and displayName metadata per adapter", () => {
    const brevo = getAdapter("brevo");
    const smtp2go = getAdapter("smtp2go");
    const amazonSes = getAdapter("amazon-ses");
    const mandrill = getAdapter("mandrill");

    expect(brevo?.slug).toBe("brevo");
    expect(brevo?.displayName).toBe("Brevo");
    expect(smtp2go?.slug).toBe("smtp2go");
    expect(smtp2go?.displayName).toBe("SMTP2GO");
    expect(amazonSes?.slug).toBe("amazon-ses");
    expect(amazonSes?.displayName).toBe("Amazon SES");
    expect(mandrill?.slug).toBe("mandrill");
    expect(mandrill?.displayName).toBe("Mandrill");
  });

  it("reports which providers have a live webhook receiver", () => {
    for (const slug of [
      "resend",
      "brevo",
      "smtp2go",
      "amazon-ses",
      "postmark",
      "mailgun",
      "sendgrid",
      "mailjet",
      "sparkpost",
      "mandrill",
    ]) {
      expect(hasWebhookReceiver(slug)).toBe(true);
    }
    expect(hasWebhookReceiver("")).toBe(false);
    expect(hasWebhookReceiver("unknown-provider")).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import { PROVIDER_CREDENTIAL_FIELDS, validateCredentials } from "@/lib/provider-credential-schemas";

describe("PROVIDER_CREDENTIAL_FIELDS", () => {
  it("defines fields for known providers", () => {
    for (const slug of ["resend", "brevo", "smtp2go", "postmark", "sendgrid"]) {
      expect(PROVIDER_CREDENTIAL_FIELDS[slug]).toBeDefined();
      expect(PROVIDER_CREDENTIAL_FIELDS[slug]!.length).toBeGreaterThan(0);
    }
  });

  it("uses password type for secret fields", () => {
    const resend = PROVIDER_CREDENTIAL_FIELDS["resend"]!;
    expect(resend[0]!.type).toBe("password");
    expect(resend[0]!.required).toBe(true);
  });
});

describe("validateCredentials", () => {
  it("passes when all required fields are present", () => {
    expect(() => validateCredentials("resend", { api_key: "re_abc" })).not.toThrow();
    expect(() =>
      validateCredentials("mailgun", {
        api_key: "key-1",
        domain: "mg.example.com",
      }),
    ).not.toThrow();
  });

  it("throws for unknown provider slug", () => {
    expect(() => validateCredentials("unknown", {})).toThrow("Unknown provider: unknown");
  });

  it("throws when a required field is missing", () => {
    expect(() => validateCredentials("resend", {})).toThrow(
      "Missing required credential: Resend API Key",
    );
  });

  it("throws when a required field is whitespace-only", () => {
    expect(() => validateCredentials("resend", { api_key: "   " })).toThrow(
      "Missing required credential",
    );
  });

  it("allows optional fields to be omitted", () => {
    expect(() =>
      validateCredentials("mailgun", {
        api_key: "key",
        domain: "mg.example.com",
      }),
    ).not.toThrow();
  });

  it("validates multi-field providers fully", () => {
    expect(() =>
      validateCredentials("amazon-ses", {
        access_key: "AKIA",
        secret_key: "secret",
      }),
    ).toThrow("Missing required credential: AWS Region");

    expect(() =>
      validateCredentials("amazon-ses", {
        access_key: "AKIA",
        secret_key: "secret",
        region: "us-east-1",
      }),
    ).not.toThrow();
  });
});

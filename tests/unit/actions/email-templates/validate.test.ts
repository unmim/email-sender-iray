import { describe, it, expect } from "vitest";
import { validateTemplateInput } from "@/actions/email-templates/validate";

const BASE = {
  name: "Welcome",
  htmlBody: "<p>Hi</p>{{content}}",
};

describe("validateTemplateInput", () => {
  it("accepts a minimal valid template and trims the name", () => {
    const result = validateTemplateInput({ ...BASE, name: "  Welcome  " });
    expect(result).toEqual({
      name: "Welcome",
      subject: null,
      htmlBody: "<p>Hi</p>{{content}}",
      textBody: null,
    });
  });

  it("rejects names over 120 characters", () => {
    expect(() => validateTemplateInput({ ...BASE, name: "x".repeat(121) })).toThrow(
      "120 characters",
    );
  });

  it("rejects subjects over 500 characters", () => {
    expect(() => validateTemplateInput({ ...BASE, subject: "x".repeat(501) })).toThrow(
      "500 characters",
    );
  });

  it("rejects HTML bodies over 200KB", () => {
    expect(() =>
      validateTemplateInput({ ...BASE, htmlBody: `{{content}}${"x".repeat(200_001)}` }),
    ).toThrow("200KB");
  });

  it("rejects text bodies over 50KB", () => {
    expect(() =>
      validateTemplateInput({ ...BASE, textBody: `{{content}}${"x".repeat(50_001)}` }),
    ).toThrow("50KB");
  });

  it("rejects text bodies without a content placeholder", () => {
    expect(() => validateTemplateInput({ ...BASE, textBody: "plain" })).toThrow("{{content}}");
  });
});

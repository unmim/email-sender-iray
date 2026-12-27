import { describe, it, expect } from "vitest";

import { parseGeneratedDraft } from "@/lib/ai/output-validation";
import { AiProviderError } from "@/lib/ai/types";
import { AI_MAX_BODY_CHARS, AI_MAX_SUBJECT_CHARS } from "@/lib/ai/config";

describe("parseGeneratedDraft", () => {
  it("parses a well-formed response into subject and body", () => {
    const result = parseGeneratedDraft(
      "Subject: Order update\n\nHello team,\n\nEverything ships Monday.",
    );
    expect(result).toEqual({
      subject: "Order update",
      body: "Hello team,\n\nEverything ships Monday.",
    });
  });

  it("accepts a case-insensitive subject prefix and extra spacing", () => {
    const result = parseGeneratedDraft("subject:   hello \n\nbody");
    expect(result.subject).toBe("hello");
  });

  it("normalizes CRLF line endings", () => {
    const result = parseGeneratedDraft("Subject: hi\r\n\r\nBody line");
    expect(result).toEqual({ subject: "hi", body: "Body line" });
  });

  it("sanitizes control characters out of the subject", () => {
    const result = parseGeneratedDraft("Subject: order\u0007status\n\nplain body");
    expect(result.subject).toBe("order status");
  });

  it("removes code fences from the response", () => {
    const result = parseGeneratedDraft("Subject: fenced\n\n```text\nbody content\n```");
    expect(result.body).toContain("body content");
    expect(result.body).not.toContain("```");
  });

  it.each([
    ["empty string", ""],
    ["whitespace only", "   "],
  ])("rejects a %s response as MALFORMED", (_label, text) => {
    try {
      parseGeneratedDraft(text);
      expect.unreachable("expected MALFORMED");
    } catch (error) {
      expect(error).toBeInstanceOf(AiProviderError);
      expect((error as AiProviderError).code).toBe("MALFORMED");
    }
  });

  it("rejects a non-string response", () => {
    expect(() => parseGeneratedDraft(undefined)).toThrow(AiProviderError);
    expect(() => parseGeneratedDraft({ subject: "hi" } as unknown as string)).toThrow(
      AiProviderError,
    );
  });

  it("rejects a response missing the subject line", () => {
    expect(() => parseGeneratedDraft("Hello,\n\nno subject here")).toThrow(/subject\/body format/);
  });

  it("rejects a response with an empty body", () => {
    expect(() => parseGeneratedDraft("Subject: only a subject\n\n   ")).toThrow(
      /subject\/body format/,
    );
  });

  it("rejects an oversized subject", () => {
    const text = `Subject: ${"s".repeat(AI_MAX_SUBJECT_CHARS + 1)}\n\nbody`;
    expect(() => parseGeneratedDraft(text)).toThrow(/subject is too long/);
  });

  it("rejects an oversized body", () => {
    const text = `Subject: ok\n\n${"b".repeat(AI_MAX_BODY_CHARS + 1)}`;
    expect(() => parseGeneratedDraft(text)).toThrow(/body is too long/);
  });
});

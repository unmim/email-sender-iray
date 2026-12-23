import { describe, it, expect } from "vitest";
import { parseSendRequest, SEND_REQUEST_FIELDS } from "@/lib/api/send-request";
import { ValidationError } from "@/domain/errors";

const VALID = {
  from: "sender@example.com",
  to: ["recipient@example.com"],
  subject: "Welcome",
  html: "<p>Hello</p>",
};

describe("SEND_REQUEST_FIELDS", () => {
  it("accepts exactly the documented request fields", () => {
    expect([...SEND_REQUEST_FIELDS]).toEqual([
      "from",
      "to",
      "subject",
      "html",
      "text",
      "reply_to",
      "tag",
      "idempotency_key",
      "metadata",
    ]);
  });
});

describe("parseSendRequest", () => {
  it("returns the normalized request", () => {
    expect(
      parseSendRequest({
        ...VALID,
        text: "Hello",
        reply_to: "support@example.com",
        tag: "onboarding",
        idempotency_key: "key-1",
        metadata: { campaign: "spring" },
      }),
    ).toEqual({
      from: "sender@example.com",
      to: ["recipient@example.com"],
      subject: "Welcome",
      html: "<p>Hello</p>",
      text: "Hello",
      replyTo: "support@example.com",
      tag: "onboarding",
      idempotencyKey: "key-1",
      metadata: { campaign: "spring" },
    });
  });

  it("accepts a text-only body", () => {
    const result = parseSendRequest({
      from: VALID.from,
      to: VALID.to,
      subject: VALID.subject,
      text: "Hello",
    });

    expect(result.html).toBeUndefined();
    expect(result.text).toBe("Hello");
  });

  it("rejects a missing from address", () => {
    expect(() => parseSendRequest({ ...VALID, from: undefined })).toThrow(ValidationError);
    expect(() => parseSendRequest({ ...VALID, from: undefined })).toThrow(
      "Missing or invalid 'from' field",
    );
  });

  it("rejects a missing or empty recipient list", () => {
    expect(() => parseSendRequest({ ...VALID, to: [] })).toThrow(
      "Missing or invalid 'to' field (must be non-empty array)",
    );
    expect(() => parseSendRequest({ ...VALID, to: "recipient@example.com" })).toThrow(
      "Missing or invalid 'to' field (must be non-empty array)",
    );
  });

  it("rejects a missing subject", () => {
    expect(() => parseSendRequest({ ...VALID, subject: "" })).toThrow(
      "Missing or invalid 'subject' field",
    );
  });

  it("rejects malformed addresses", () => {
    expect(() => parseSendRequest({ ...VALID, from: "not-an-email" })).toThrow(
      "Invalid 'from' email address",
    );
    expect(() => parseSendRequest({ ...VALID, to: ["not-an-email"] })).toThrow(
      "Invalid 'to' email address: not-an-email",
    );
  });

  it("rejects more than fifty recipients", () => {
    const to = Array.from({ length: 51 }, (_, index) => `recipient${index}@example.com`);

    expect(() => parseSendRequest({ ...VALID, to })).toThrow("Too many recipients (max 50)");
  });

  it("rejects optional fields with the wrong type", () => {
    expect(() => parseSendRequest({ ...VALID, html: 42 })).toThrow("'html' must be a string");
    expect(() => parseSendRequest({ ...VALID, text: 42 })).toThrow("'text' must be a string");
    expect(() => parseSendRequest({ ...VALID, reply_to: 42 })).toThrow(
      "'reply_to' must be a string",
    );
    expect(() => parseSendRequest({ ...VALID, tag: 42 })).toThrow("'tag' must be a string");
    expect(() => parseSendRequest({ ...VALID, idempotency_key: 42 })).toThrow(
      "'idempotency_key' must be a string",
    );
  });

  it("rejects a malformed reply_to address", () => {
    expect(() => parseSendRequest({ ...VALID, reply_to: "not-an-email" })).toThrow(
      "Invalid 'reply_to' email address",
    );
  });

  it("requires a body", () => {
    expect(() => parseSendRequest({ ...VALID, html: undefined, text: undefined })).toThrow(
      "Either 'html' or 'text' body is required",
    );
  });

  it("rejects metadata that is not an object", () => {
    expect(() => parseSendRequest({ ...VALID, metadata: "campaign" })).toThrow(
      "'metadata' must be an object",
    );
    expect(() => parseSendRequest({ ...VALID, metadata: ["campaign"] })).toThrow(
      "'metadata' must be an object",
    );
  });

  it("treats null metadata as absent", () => {
    expect(parseSendRequest({ ...VALID, metadata: null }).metadata).toBeUndefined();
  });
});

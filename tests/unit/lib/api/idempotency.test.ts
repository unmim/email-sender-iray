import { describe, it, expect } from "vitest";
import {
  idempotencyPayloadMatches,
  stableStringify,
  type SendIdempotencyPayload,
  type StoredSendPayload,
} from "@/lib/api/idempotency";

const PAYLOAD: SendIdempotencyPayload = {
  from: "sender@example.com",
  to: ["first@example.com", "second@example.com"],
  subject: "Welcome",
  html: "<p>Hello</p>",
  text: "Hello",
  replyTo: "support@example.com",
  tag: "onboarding",
  metadata: { campaign: "spring", nested: { b: 2, a: 1 } },
};

const STORED: StoredSendPayload = {
  fromAddress: "sender@example.com",
  toAddresses: JSON.stringify(["first@example.com", "second@example.com"]),
  subject: "Welcome",
  htmlBody: "<p>Hello</p>",
  textBody: "Hello",
  replyToAddress: "support@example.com",
  tag: "onboarding",
  metadata: JSON.stringify({ nested: { a: 1, b: 2 }, campaign: "spring" }),
};

const EMPTY_PAYLOAD: SendIdempotencyPayload = {
  from: "sender@example.com",
  to: [],
};

const EMPTY_STORED: StoredSendPayload = {
  fromAddress: "sender@example.com",
  toAddresses: "",
  subject: null,
  htmlBody: null,
  textBody: null,
  replyToAddress: null,
  tag: null,
  metadata: null,
};

describe("idempotencyPayloadMatches", () => {
  it("accepts the same payload", () => {
    expect(idempotencyPayloadMatches(PAYLOAD, STORED)).toBe(true);
  });

  it("accepts metadata whose keys are in a different order", () => {
    expect(idempotencyPayloadMatches(PAYLOAD, STORED)).toBe(true);
  });

  it("treats an omitted optional field as the stored empty value", () => {
    expect(
      idempotencyPayloadMatches(
        { from: "sender@example.com", to: ["first@example.com", "second@example.com"] },
        {
          ...STORED,
          subject: null,
          htmlBody: null,
          textBody: null,
          replyToAddress: null,
          tag: null,
          metadata: "{}",
        },
      ),
    ).toBe(true);
  });

  it("rejects a different sender", () => {
    expect(idempotencyPayloadMatches({ ...PAYLOAD, from: "other@example.com" }, STORED)).toBe(
      false,
    );
  });

  it("rejects different recipients", () => {
    expect(idempotencyPayloadMatches({ ...PAYLOAD, to: ["first@example.com"] }, STORED)).toBe(
      false,
    );
  });

  it("rejects a recipient list where only some recipients match", () => {
    expect(
      idempotencyPayloadMatches(
        { ...PAYLOAD, to: ["first@example.com", "other@example.com"] },
        STORED,
      ),
    ).toBe(false);
  });

  it("rejects recipients in a different order", () => {
    expect(
      idempotencyPayloadMatches(
        { ...PAYLOAD, to: ["second@example.com", "first@example.com"] },
        STORED,
      ),
    ).toBe(false);
  });

  it("rejects a different subject", () => {
    expect(idempotencyPayloadMatches({ ...PAYLOAD, subject: "Other" }, STORED)).toBe(false);
  });

  it("rejects a different body", () => {
    expect(idempotencyPayloadMatches({ ...PAYLOAD, html: "<p>Other</p>" }, STORED)).toBe(false);
  });

  it.each([
    ["text", { text: "Other" }],
    ["reply-to", { replyTo: "other@example.com" }],
    ["tag", { tag: "other" }],
  ])("rejects a different %s", (_label, patch) => {
    expect(idempotencyPayloadMatches({ ...PAYLOAD, ...patch }, STORED)).toBe(false);
  });

  it("rejects different metadata", () => {
    expect(
      idempotencyPayloadMatches({ ...PAYLOAD, metadata: { campaign: "summer" } }, STORED),
    ).toBe(false);
  });

  it("rejects a malformed stored payload instead of throwing", () => {
    expect(
      idempotencyPayloadMatches(PAYLOAD, { ...STORED, toAddresses: "not-json", metadata: "{" }),
    ).toBe(false);
  });

  it("treats non-object stored metadata as empty metadata", () => {
    const payload = { ...PAYLOAD, metadata: {} };

    expect(idempotencyPayloadMatches(payload, { ...STORED, metadata: "[]" })).toBe(true);
    expect(idempotencyPayloadMatches(payload, { ...STORED, metadata: "null" })).toBe(true);
    expect(idempotencyPayloadMatches(payload, { ...STORED, metadata: '"text"' })).toBe(true);
    expect(idempotencyPayloadMatches(payload, { ...STORED, metadata: "{" })).toBe(true);
    expect(idempotencyPayloadMatches(payload, { ...STORED, metadata: "42" })).toBe(true);
    expect(idempotencyPayloadMatches(payload, { ...STORED, metadata: "true" })).toBe(true);
  });

  it("treats a null stored recipient field as an empty list", () => {
    expect(
      idempotencyPayloadMatches(EMPTY_PAYLOAD, {
        ...EMPTY_STORED,
        toAddresses: null as unknown as string,
      }),
    ).toBe(true);
  });

  it("accepts an empty payload when stored values and metadata are absent", () => {
    expect(idempotencyPayloadMatches(EMPTY_PAYLOAD, EMPTY_STORED)).toBe(true);
    expect(idempotencyPayloadMatches(EMPTY_PAYLOAD, { ...EMPTY_STORED, toAddresses: "" })).toBe(
      true,
    );
    expect(idempotencyPayloadMatches(EMPTY_PAYLOAD, { ...EMPTY_STORED, metadata: "" })).toBe(true);
  });

  it("treats malformed or non-array stored recipients as empty", () => {
    expect(idempotencyPayloadMatches(EMPTY_PAYLOAD, { ...EMPTY_STORED, toAddresses: "{}" })).toBe(
      true,
    );
    expect(idempotencyPayloadMatches(EMPTY_PAYLOAD, { ...EMPTY_STORED, toAddresses: "null" })).toBe(
      true,
    );
    expect(idempotencyPayloadMatches(EMPTY_PAYLOAD, { ...EMPTY_STORED, toAddresses: "{" })).toBe(
      true,
    );
  });

  it("ignores non-string entries in the stored recipient list", () => {
    const stored = { ...EMPTY_STORED, toAddresses: JSON.stringify([1, "only@example.com", null]) };

    expect(
      idempotencyPayloadMatches({ from: "sender@example.com", to: ["only@example.com"] }, stored),
    ).toBe(true);
  });

  it("treats empty optional strings as matching omitted stored values", () => {
    const payload: SendIdempotencyPayload = {
      from: "sender@example.com",
      to: ["first@example.com", "second@example.com"],
      subject: "",
      html: "",
      text: "",
      replyTo: "",
      tag: "",
      metadata: {},
    };

    expect(
      idempotencyPayloadMatches(payload, {
        ...STORED,
        subject: null,
        htmlBody: null,
        textBody: null,
        replyToAddress: null,
        tag: null,
        metadata: null,
      }),
    ).toBe(true);
  });
});

describe("stableStringify", () => {
  it("sorts object keys recursively", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it("sorts keys using both comparison directions", () => {
    expect(stableStringify({ c: 1, b: 2, a: 3, d: 4 })).toBe('{"a":3,"b":2,"c":1,"d":4}');
    expect(stableStringify({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
    expect(stableStringify({ a: 1, b: 2 })).toBe('{"a":1,"b":2}');
  });

  it("serializes primitives, null, and undefined", () => {
    expect(stableStringify(null)).toBe("null");
    expect(stableStringify(undefined)).toBe("null");
    expect(stableStringify(42)).toBe("42");
    expect(stableStringify(true)).toBe("true");
    expect(stableStringify("x")).toBe('"x"');
  });

  it("preserves array order", () => {
    expect(stableStringify(["b", "a"])).toBe('["b","a"]');
  });
});

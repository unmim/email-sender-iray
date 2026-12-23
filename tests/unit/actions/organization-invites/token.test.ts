import { describe, it, expect } from "vitest";

import { isValidInviteTokenFormat } from "@/actions/organization-invites/token";

describe("isValidInviteTokenFormat", () => {
  it("accepts 64 lowercase hex characters", async () => {
    const { randomHex } = await import("@/lib/crypto");
    expect(isValidInviteTokenFormat(randomHex(32))).toBe(true);
    expect(
      isValidInviteTokenFormat("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"),
    ).toBe(true);
  });

  it("rejects legacy short tokens, empty strings, and non-hex input", () => {
    expect(isValidInviteTokenFormat("")).toBe(false);
    expect(isValidInviteTokenFormat("tok_abc123")).toBe(false);
    expect(isValidInviteTokenFormat("x".repeat(64))).toBe(false);
    expect(isValidInviteTokenFormat("X".repeat(64))).toBe(false);
    expect(isValidInviteTokenFormat("0".repeat(63))).toBe(false);
    expect(isValidInviteTokenFormat("0".repeat(65))).toBe(false);
    expect(isValidInviteTokenFormat(" 0123" + "0".repeat(59))).toBe(false);
  });
});

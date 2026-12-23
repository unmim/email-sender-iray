import { describe, it, expect } from "vitest";
import { splitDisplayName } from "@/lib/providers/email-address";

describe("splitDisplayName", () => {
  it("returns a bare email unchanged", () => {
    expect(splitDisplayName("sender@example.com")).toEqual({
      email: "sender@example.com",
    });
  });

  it("splits a display name from angle-bracket format", () => {
    expect(splitDisplayName("Acme <onboarding@acme.dev>")).toEqual({
      name: "Acme",
      email: "onboarding@acme.dev",
    });
  });

  it("trims whitespace and strips surrounding quotes from the name", () => {
    expect(splitDisplayName('  "Acme Team"  <onboarding@acme.dev>  ')).toEqual({
      name: "Acme Team",
      email: "onboarding@acme.dev",
    });
  });

  it("returns the raw value as email when brackets hold no address", () => {
    expect(splitDisplayName("not-an-email")).toEqual({ email: "not-an-email" });
    expect(splitDisplayName("Acme <not-an-email>")).toEqual({
      email: "Acme <not-an-email>",
    });
  });
});

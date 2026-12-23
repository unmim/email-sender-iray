import { describe, it, expect } from "vitest";
import {
  DEFAULT_OAUTH_ERROR_MESSAGE,
  describeOAuthError,
  isKnownOAuthError,
} from "@/lib/auth-messages";

describe("describeOAuthError", () => {
  it("returns the fallback when no code is present", () => {
    expect(describeOAuthError(null)).toBe(DEFAULT_OAUTH_ERROR_MESSAGE);
    expect(describeOAuthError(undefined)).toBe(DEFAULT_OAUTH_ERROR_MESSAGE);
    expect(describeOAuthError("")).toBe(DEFAULT_OAUTH_ERROR_MESSAGE);
  });

  it("explains how to resolve an unlinked existing account", () => {
    expect(describeOAuthError("account_not_linked")).toContain("Settings → Security");
  });

  it("explains that Google sign-in was cancelled", () => {
    expect(describeOAuthError("access_denied")).toBe("Google sign-in was cancelled.");
  });

  it("explains a rejected unverified Google email", () => {
    expect(describeOAuthError("email_not_verified")).toContain("verified");
  });

  it("returns the fallback for unknown codes", () => {
    expect(describeOAuthError("some_future_code")).toBe(DEFAULT_OAUTH_ERROR_MESSAGE);
  });
});

describe("isKnownOAuthError", () => {
  it("recognizes mapped codes", () => {
    expect(isKnownOAuthError("account_already_linked_to_different_user")).toBe(true);
  });

  it("rejects empty and unknown codes", () => {
    expect(isKnownOAuthError(null)).toBe(false);
    expect(isKnownOAuthError("")).toBe(false);
    expect(isKnownOAuthError("some_future_code")).toBe(false);
  });
});

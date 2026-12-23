import { describe, it, expect, afterEach, vi } from "vitest";
import { DEFAULT_AUTH_CALLBACK_URL, resolveAuthCallbackUrl } from "@/lib/auth-redirect";

function setSearch(search: string): void {
  window.history.replaceState(null, "", `/${search}`);
}

describe("resolveAuthCallbackUrl", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
  });

  it("defaults to the dashboard", () => {
    setSearch("");

    expect(resolveAuthCallbackUrl()).toBe(DEFAULT_AUTH_CALLBACK_URL);
  });

  it("honours a relative callback target", () => {
    setSearch("?callbackUrl=/dashboard/email-providers");

    expect(resolveAuthCallbackUrl()).toBe("/dashboard/email-providers");
  });

  it("rejects absolute URLs so the callback cannot leave the app", () => {
    setSearch("?callbackUrl=https://evil.example/steal");

    expect(resolveAuthCallbackUrl()).toBe(DEFAULT_AUTH_CALLBACK_URL);
  });

  it("rejects protocol-relative URLs", () => {
    setSearch("?callbackUrl=//evil.example/steal");

    expect(resolveAuthCallbackUrl()).toBe(DEFAULT_AUTH_CALLBACK_URL);
  });

  it("falls back during server rendering where there is no window", () => {
    vi.stubGlobal("window", undefined);

    expect(resolveAuthCallbackUrl()).toBe(DEFAULT_AUTH_CALLBACK_URL);
  });
});

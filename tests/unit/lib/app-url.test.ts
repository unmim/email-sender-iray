import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { env } from "cloudflare:workers";
import { buildAppUrl, getAppOrigin } from "@/lib/app-url";

const testEnv = env as unknown as Record<string, unknown>;

function resetAmbientEnv(): void {
  for (const key of Object.keys(testEnv)) delete testEnv[key];
}

describe("getAppOrigin", () => {
  beforeEach(() => {
    resetAmbientEnv();
    vi.stubEnv("BETTER_AUTH_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetAmbientEnv();
  });

  it("prefers the auth URL as the canonical origin", () => {
    testEnv.BETTER_AUTH_URL = "https://app.esiray.test/sign-in";
    testEnv.NEXT_PUBLIC_APP_URL = "https://other.esiray.test";

    expect(getAppOrigin()).toBe("https://app.esiray.test");
  });

  it("falls back to the public app URL", () => {
    testEnv.NEXT_PUBLIC_APP_URL = "https://public.esiray.test/";

    expect(getAppOrigin()).toBe("https://public.esiray.test");
  });

  it("returns null when no URL is configured", () => {
    expect(getAppOrigin()).toBeNull();
  });

  it("returns null for a malformed URL", () => {
    testEnv.BETTER_AUTH_URL = "not a url";

    expect(getAppOrigin()).toBeNull();
  });
});

describe("buildAppUrl", () => {
  beforeEach(() => {
    resetAmbientEnv();
    vi.stubEnv("BETTER_AUTH_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    resetAmbientEnv();
  });

  it("builds an absolute URL from a path", () => {
    testEnv.BETTER_AUTH_URL = "https://app.esiray.test";

    expect(buildAppUrl("/invite/abc")).toBe("https://app.esiray.test/invite/abc");
  });

  it("adds the leading slash when it is missing", () => {
    testEnv.BETTER_AUTH_URL = "https://app.esiray.test";

    expect(buildAppUrl("invite/abc")).toBe("https://app.esiray.test/invite/abc");
  });

  it("returns null when no origin is configured", () => {
    expect(buildAppUrl("/invite/abc")).toBeNull();
  });
});

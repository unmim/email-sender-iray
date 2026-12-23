import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { env } from "cloudflare:workers";
import { isTruthyEnvFlag, readServerEnv } from "@/lib/server-env";

const testEnv = env as unknown as Record<string, unknown>;

function resetAmbientEnv(): void {
  for (const key of Object.keys(testEnv)) delete testEnv[key];
}

describe("readServerEnv", () => {
  beforeEach(resetAmbientEnv);
  afterEach(() => {
    vi.unstubAllEnvs();
    resetAmbientEnv();
  });

  it("reads a Worker binding value", () => {
    testEnv.EMAIL_FROM = "security@mail.esiray.app";

    expect(readServerEnv("EMAIL_FROM")).toBe("security@mail.esiray.app");
  });

  it("falls back to the process environment", () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "client-id.apps.googleusercontent.com");

    expect(readServerEnv("GOOGLE_CLIENT_ID")).toBe("client-id.apps.googleusercontent.com");
  });

  it("prefers the Worker binding over the process environment", () => {
    testEnv.EMAIL_FROM = "worker@mail.esiray.app";
    vi.stubEnv("EMAIL_FROM", "process@mail.esiray.app");

    expect(readServerEnv("EMAIL_FROM")).toBe("worker@mail.esiray.app");
  });

  it("returns undefined for missing or empty values", () => {
    vi.stubEnv("EMAIL_REPLY_TO", "");

    expect(readServerEnv("EMAIL_REPLY_TO")).toBeUndefined();
    expect(readServerEnv("UNSET_VARIABLE")).toBeUndefined();
  });
});

describe("isTruthyEnvFlag", () => {
  it("accepts the documented truthy spellings", () => {
    expect(isTruthyEnvFlag("1")).toBe(true);
    expect(isTruthyEnvFlag("true")).toBe(true);
    expect(isTruthyEnvFlag("TRUE")).toBe(true);
    expect(isTruthyEnvFlag("yes")).toBe(true);
    expect(isTruthyEnvFlag(" on ")).toBe(true);
  });

  it("treats unset, empty and falsey values as off", () => {
    expect(isTruthyEnvFlag(undefined)).toBe(false);
    expect(isTruthyEnvFlag("")).toBe(false);
    expect(isTruthyEnvFlag("0")).toBe(false);
    expect(isTruthyEnvFlag("false")).toBe(false);
    expect(isTruthyEnvFlag("no")).toBe(false);
    expect(isTruthyEnvFlag("enabled")).toBe(false);
  });
});

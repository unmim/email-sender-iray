import { describe, it, expect, vi, afterEach } from "vitest";
import { env } from "cloudflare:workers";

import { isGoogleSignInConfigured } from "@/lib/auth-providers";

const testEnv = env as unknown as Record<string, unknown>;

describe("isGoogleSignInConfigured", () => {
  afterEach(() => {
    delete testEnv.GOOGLE_CLIENT_ID;
    delete testEnv.GOOGLE_CLIENT_SECRET;
  });

  it("is false when neither credential is set", () => {
    expect(isGoogleSignInConfigured()).toBe(false);
  });

  it("is false when only the client id is set", () => {
    testEnv.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com";

    expect(isGoogleSignInConfigured()).toBe(false);
  });

  it("is false when only the client secret is set", () => {
    testEnv.GOOGLE_CLIENT_SECRET = "client-secret";

    expect(isGoogleSignInConfigured()).toBe(false);
  });

  it("is true when both credentials are set", () => {
    testEnv.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com";
    testEnv.GOOGLE_CLIENT_SECRET = "client-secret";

    expect(isGoogleSignInConfigured()).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import {
  isDeployedBootstrapEnvironment,
  MIN_BOOTSTRAP_PASSWORD_LENGTH,
  resolveAdminBootstrap,
  validateBootstrapPassword,
  type BootstrapEnv,
} from "@/lib/bootstrap-config";

const STRONG_PASSWORD = "test-only-fixture-passphrase-2026";

describe("validateBootstrapPassword", () => {
  it("accepts a long, non-default password", () => {
    expect(validateBootstrapPassword(STRONG_PASSWORD)).toBeNull();
  });

  it("rejects empty and short passwords", () => {
    expect(validateBootstrapPassword("")).toContain("empty");
    expect(validateBootstrapPassword("a".repeat(MIN_BOOTSTRAP_PASSWORD_LENGTH - 1))).toContain(
      "at least",
    );
    expect(validateBootstrapPassword("a".repeat(MIN_BOOTSTRAP_PASSWORD_LENGTH))).not.toBeNull();
    expect(validateBootstrapPassword("Abcd1234!xyz-a")).toContain("at least");
  });

  it("rejects known default placeholders regardless of case or whitespace", () => {
    for (const placeholder of [
      "changeme-strong-password",
      "CHANGEME-STRONG-PASSWORD",
      "  admin123  ",
      "Admin1234",
      "password",
      "admin",
      "letmein",
      "s3cret-pass",
      "test-admin-password",
    ]) {
      expect(validateBootstrapPassword(placeholder), placeholder).not.toBeNull();
    }
  });

  it("rejects passwords without enough unique characters", () => {
    expect(validateBootstrapPassword("aaaaaaaaaaaaaaaa")).not.toBeNull();
    expect(validateBootstrapPassword("abababababababab")).not.toBeNull();
    expect(validateBootstrapPassword("abcabcabcabcabcabc")).not.toBeNull();
    expect(validateBootstrapPassword("abcdabcdabcdabcd")).toBeNull();
  });

  it("rejects a password equal to the admin email local part", () => {
    const email = "super-long-admin-name@esiray.test";
    expect(validateBootstrapPassword("super-long-admin-name", email)).toContain("local part");
    expect(validateBootstrapPassword(`${email.split("@")[0]}-extra`, email)).toBeNull();
  });

  it("does not apply the local-part check for short local parts", () => {
    expect(validateBootstrapPassword("root", "root@esiray.test")).toContain("at least");
  });
});

describe("isDeployedBootstrapEnvironment", () => {
  it("treats localhost and loopback URLs as local", () => {
    expect(isDeployedBootstrapEnvironment({ BETTER_AUTH_URL: "http://localhost:3000" })).toBe(
      false,
    );
    expect(isDeployedBootstrapEnvironment({ NEXT_PUBLIC_APP_URL: "http://127.0.0.1:3311" })).toBe(
      false,
    );
    expect(isDeployedBootstrapEnvironment({ BETTER_AUTH_URL: "http://app.localhost" })).toBe(false);
    expect(isDeployedBootstrapEnvironment({ BETTER_AUTH_URL: "http://[::1]:3000" })).toBe(false);
  });

  it("treats non-loopback URLs as deployed", () => {
    expect(isDeployedBootstrapEnvironment({ BETTER_AUTH_URL: "https://app.esiray.com" })).toBe(
      true,
    );
    expect(
      isDeployedBootstrapEnvironment({ NEXT_PUBLIC_APP_URL: "https://staging.esiray.com" }),
    ).toBe(true);
  });

  it("fails closed when configured URLs are malformed", () => {
    expect(isDeployedBootstrapEnvironment({ BETTER_AUTH_URL: "not a url" })).toBe(true);
  });

  it("prefers BETTER_AUTH_URL when both URLs are present", () => {
    expect(
      isDeployedBootstrapEnvironment({
        BETTER_AUTH_URL: "http://localhost:3000",
        NEXT_PUBLIC_APP_URL: "https://app.esiray.com",
      }),
    ).toBe(false);
  });

  it("falls back to NODE_ENV when no URL is configured", () => {
    expect(isDeployedBootstrapEnvironment({})).toBe(process.env.NODE_ENV === "production");
  });
});

describe("resolveAdminBootstrap", () => {
  const baseEnv: BootstrapEnv = {
    ADMIN_EMAIL: "root@esiray.test",
    ADMIN_PASSWORD: STRONG_PASSWORD,
    ADMIN_NAME: "Site Admin",
    ALLOW_SEED: "true",
    BETTER_AUTH_URL: "http://localhost:3000",
  };

  it("returns the admin config for a valid local bootstrap", () => {
    expect(resolveAdminBootstrap(baseEnv)).toEqual({
      admin: {
        email: "root@esiray.test",
        password: STRONG_PASSWORD,
        name: "Site Admin",
      },
    });
  });

  it("does nothing when ALLOW_SEED is not explicitly true or credentials are missing", () => {
    expect(resolveAdminBootstrap({ ...baseEnv, ALLOW_SEED: "false" })).toEqual({ admin: null });
    expect(resolveAdminBootstrap({ ...baseEnv, ALLOW_SEED: undefined })).toEqual({ admin: null });
    expect(resolveAdminBootstrap({ ...baseEnv, ADMIN_PASSWORD: undefined })).toEqual({
      admin: null,
    });
    expect(resolveAdminBootstrap({ ...baseEnv, ADMIN_EMAIL: "   " })).toEqual({ admin: null });
  });

  it("refuses a weak or default password locally", () => {
    const result = resolveAdminBootstrap({ ...baseEnv, ADMIN_PASSWORD: "admin123" });
    expect(result.admin).toBeNull();
    expect(result.refusalReason).toContain("at least");
  });

  it("requires the explicit deployed bootstrap confirmation flag", () => {
    const deployed = { ...baseEnv, BETTER_AUTH_URL: "https://app.esiray.com" };
    const withoutFlag = resolveAdminBootstrap(deployed);
    expect(withoutFlag.admin).toBeNull();
    expect(withoutFlag.refusalReason).toContain("ALLOW_DEPLOYED_BOOTSTRAP");

    const withFlag = resolveAdminBootstrap({ ...deployed, ALLOW_DEPLOYED_BOOTSTRAP: "true" });
    expect(withFlag.admin).toEqual({
      email: "root@esiray.test",
      password: STRONG_PASSWORD,
      name: "Site Admin",
    });
  });

  it("rejects the template admin email in deployed environments", () => {
    const result = resolveAdminBootstrap({
      ...baseEnv,
      ADMIN_EMAIL: "admin@example.com",
      ALLOW_DEPLOYED_BOOTSTRAP: "true",
      BETTER_AUTH_URL: "https://app.esiray.com",
    });
    expect(result.admin).toBeNull();
    expect(result.refusalReason).toContain("ADMIN_EMAIL");
  });

  it("still validates password strength in a deployed bootstrap", () => {
    const result = resolveAdminBootstrap({
      ...baseEnv,
      ADMIN_PASSWORD: "changeme-strong-password",
      ALLOW_DEPLOYED_BOOTSTRAP: "true",
      BETTER_AUTH_URL: "https://app.esiray.com",
    });
    expect(result.admin).toBeNull();
    expect(result.refusalReason).toBeDefined();
  });
});

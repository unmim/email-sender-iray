import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Mock } from "vitest";
import { env } from "cloudflare:workers";

const testEnv = env as unknown as Record<string, unknown>;
const TEST_AUTH_SECRET = "0123456789abcdef".repeat(4);

vi.mock("better-auth", () => ({
  betterAuth: vi.fn(() => ({ __authInstance: true })),
}));

vi.mock("better-auth/adapters/drizzle", () => ({
  drizzleAdapter: vi.fn(() => ({ __drizzleAdapter: true })),
}));

vi.mock("better-auth/next-js", () => ({
  nextCookies: vi.fn(() => ({ __nextCookies: true })),
}));

vi.mock("better-auth/plugins", () => ({
  admin: vi.fn(() => ({ __adminPlugin: true })),
}));

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(() => ({ __db: true })),
}));

vi.mock("@/lib/email/auth-emails", () => ({
  deliverVerificationEmail: vi.fn(),
  deliverPasswordResetEmail: vi.fn(),
  deliverPasswordChangedEmail: vi.fn(),
}));

vi.mock("@/lib/organization-provisioning", () => ({
  provisionPersonalOrganization: vi.fn(),
}));

function setEnv(values: Record<string, string | undefined>): void {
  for (const key of Object.keys(testEnv)) delete testEnv[key];
  Object.assign(testEnv, values);
}

function enableDelivery(): void {
  testEnv.EMAIL = { send: vi.fn(async () => ({ messageId: "msg_1" })) };
  testEnv.EMAIL_FROM = "security@mail.esiray.app";
}

async function loadAuth() {
  const authModule = await import("@/lib/auth");
  const { betterAuth } = await import("better-auth");
  const emails = await import("@/lib/email/auth-emails");
  return {
    getAuth: authModule.getAuth,
    betterAuth: vi.mocked(betterAuth),
    emails: {
      deliverVerificationEmail: vi.mocked(emails.deliverVerificationEmail),
      deliverPasswordResetEmail: vi.mocked(emails.deliverPasswordResetEmail),
      deliverPasswordChangedEmail: vi.mocked(emails.deliverPasswordChangedEmail),
    },
  };
}

type AuthConfig = Record<string, unknown> & {
  socialProviders?: { google?: { clientId: string; clientSecret: string; prompt: string } };
  account?: { accountLinking?: { enabled?: boolean; disableImplicitLinking?: boolean } };
  emailAndPassword?: {
    enabled?: boolean;
    resetPasswordTokenExpiresIn?: number;
    revokeSessionsOnPasswordReset?: boolean;
    requireEmailVerification?: boolean;
    sendResetPassword?: (input: { user: { email: string }; url: string }) => Promise<void>;
    onPasswordReset?: (input: { user: { email: string } }) => Promise<void>;
  };
  emailVerification?: {
    sendOnSignUp?: boolean;
    sendOnSignIn?: boolean;
    autoSignInAfterVerification?: boolean;
    sendVerificationEmail?: (input: { user: { email: string }; url: string }) => Promise<void>;
  };
  databaseHooks?: {
    user?: {
      create?: {
        after?: (user: {
          id: string;
          name?: string | null;
          email?: string | null;
        }) => Promise<void>;
      };
    };
  };
  trustedProviders?: string[];
};

function configOf(betterAuth: Mock): AuthConfig {
  return betterAuth.mock.calls[0]?.[0] as AuthConfig;
}

describe("getAuth", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    setEnv({
      BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
      BETTER_AUTH_URL: "http://localhost:3000",
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    for (const key of Object.keys(testEnv)) delete testEnv[key];
  });

  it("passes BETTER_AUTH_URL from the workers env as baseURL", async () => {
    const { getAuth, betterAuth } = await loadAuth();

    getAuth();

    expect(betterAuth).toHaveBeenCalledTimes(1);
    expect(betterAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: "http://localhost:3000",
        secret: TEST_AUTH_SECRET,
      }),
    );
  });

  it("caches the Better Auth instance after first init", async () => {
    const { getAuth, betterAuth } = await loadAuth();

    getAuth();
    getAuth();

    expect(betterAuth).toHaveBeenCalledTimes(1);
  });

  it("leaves baseURL undefined when BETTER_AUTH_URL is not configured", async () => {
    setEnv({ BETTER_AUTH_SECRET: TEST_AUTH_SECRET, BETTER_AUTH_URL: undefined });
    const { getAuth, betterAuth } = await loadAuth();

    getAuth();

    const config = betterAuth.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(config.baseURL).toBeUndefined();
  });

  it("throws when BETTER_AUTH_SECRET is missing", async () => {
    setEnv({ BETTER_AUTH_SECRET: undefined });
    const { getAuth } = await loadAuth();

    expect(() => getAuth()).toThrow(/BETTER_AUTH_SECRET is not set/);
  });

  it.each([
    ["a base64url secret", "A".repeat(43)],
    ["a 63-character hex secret", "a".repeat(63)],
    ["a 65-character hex secret", "a".repeat(65)],
    ["a 64-character non-hex secret", "g".repeat(64)],
  ])("rejects %s as BETTER_AUTH_SECRET", async (_label, value) => {
    setEnv({ BETTER_AUTH_SECRET: value });
    const { getAuth } = await loadAuth();

    expect(() => getAuth()).toThrow(/BETTER_AUTH_SECRET must be 64 hex characters/);
  });

  it("enables Google sign-in when both credentials are configured", async () => {
    setEnv({
      BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
      BETTER_AUTH_URL: "http://localhost:3000",
      GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "client-secret",
    });
    const { getAuth, betterAuth } = await loadAuth();

    getAuth();

    expect(configOf(betterAuth).socialProviders?.google).toEqual({
      clientId: "client-id.apps.googleusercontent.com",
      clientSecret: "client-secret",
      prompt: "select_account",
    });
  });

  it("omits Google sign-in when credentials are absent", async () => {
    const { getAuth, betterAuth } = await loadAuth();

    getAuth();

    expect(configOf(betterAuth).socialProviders).toBeUndefined();
  });

  it("disables Google sign-in instead of throwing on half-configured credentials", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    setEnv({
      BETTER_AUTH_SECRET: TEST_AUTH_SECRET,
      BETTER_AUTH_URL: "http://localhost:3000",
      GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: undefined,
    });
    const { getAuth, betterAuth } = await loadAuth();

    expect(() => getAuth()).not.toThrow();
    expect(configOf(betterAuth).socialProviders).toBeUndefined();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("GOOGLE_CLIENT_SECRET"));
    errorSpy.mockRestore();
  });

  it("trusts Google but never links accounts implicitly by email", async () => {
    const { getAuth, betterAuth } = await loadAuth();

    getAuth();

    const config = configOf(betterAuth);
    expect(config.trustedProviders).toEqual(["google"]);
    expect(config.account?.accountLinking).toEqual({
      enabled: true,
      disableImplicitLinking: true,
    });
  });

  it("keeps password sign-in enabled and revokes sessions on reset", async () => {
    const { getAuth, betterAuth } = await loadAuth();

    getAuth();

    const emailAndPassword = configOf(betterAuth).emailAndPassword;
    expect(emailAndPassword?.enabled).toBe(true);
    expect(emailAndPassword?.revokeSessionsOnPasswordReset).toBe(true);
    expect(emailAndPassword?.resetPasswordTokenExpiresIn).toBe(3600);
  });

  it("delivers reset emails through the shared email layer", async () => {
    enableDelivery();
    const { getAuth, betterAuth, emails } = await loadAuth();
    getAuth();

    const sendResetPassword = configOf(betterAuth).emailAndPassword?.sendResetPassword;
    expect(sendResetPassword).toBeTypeOf("function");

    await sendResetPassword?.({
      user: { email: "member@esiray.test" },
      url: "https://esiray.test/reset",
    });
    await configOf(betterAuth).emailAndPassword?.onPasswordReset?.({
      user: { email: "member@esiray.test" },
    });

    expect(emails.deliverPasswordResetEmail).toHaveBeenCalledWith(
      "member@esiray.test",
      "https://esiray.test/reset",
    );
    expect(emails.deliverPasswordChangedEmail).toHaveBeenCalledWith("member@esiray.test");
  });

  it("keeps password reset unavailable while delivery cannot be configured", async () => {
    const { getAuth, betterAuth } = await loadAuth();
    getAuth();

    const emailAndPassword = configOf(betterAuth).emailAndPassword;
    expect(emailAndPassword?.sendResetPassword).toBeUndefined();
    expect(emailAndPassword?.enabled).toBe(true);
  });

  it("sends the verification email on sign-up and delivers it", async () => {
    enableDelivery();
    const { getAuth, betterAuth, emails } = await loadAuth();
    getAuth();

    const emailVerification = configOf(betterAuth).emailVerification;
    expect(emailVerification?.sendOnSignUp).toBe(true);
    expect(emailVerification?.sendOnSignIn).toBe(true);
    expect(emailVerification?.autoSignInAfterVerification).toBe(true);

    await emailVerification?.sendVerificationEmail?.({
      user: { email: "new-user@esiray.test" },
      url: "https://esiray.test/verify",
    });

    expect(emails.deliverVerificationEmail).toHaveBeenCalledWith(
      "new-user@esiray.test",
      "https://esiray.test/verify",
    );
  });

  it("never promises a verification email while delivery cannot be configured", async () => {
    const { getAuth, betterAuth } = await loadAuth();
    getAuth();

    const emailVerification = configOf(betterAuth).emailVerification;
    expect(emailVerification?.sendOnSignUp).toBe(false);
    expect(emailVerification?.sendOnSignIn).toBe(false);
  });

  it("keeps email verification optional by default", async () => {
    enableDelivery();
    const { getAuth, betterAuth } = await loadAuth();
    getAuth();

    expect(configOf(betterAuth).emailAndPassword?.requireEmailVerification).toBe(false);
  });

  it("enables email verification when the operator flag is set and delivery works", async () => {
    enableDelivery();
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "true");
    const { getAuth, betterAuth } = await loadAuth();
    getAuth();

    expect(configOf(betterAuth).emailAndPassword?.requireEmailVerification).toBe(true);
  });

  it("refuses to enable email verification when delivery cannot be configured", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "true");
    const { getAuth, betterAuth } = await loadAuth();

    expect(() => getAuth()).not.toThrow();
    expect(configOf(betterAuth).emailAndPassword?.requireEmailVerification).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("REQUIRE_EMAIL_VERIFICATION"));
    errorSpy.mockRestore();
  });

  it("refuses to enable email verification while the operator switch is off", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    enableDelivery();
    testEnv.EMAIL_DELIVERY_DISABLED = "true";
    vi.stubEnv("REQUIRE_EMAIL_VERIFICATION", "true");
    const { getAuth, betterAuth } = await loadAuth();

    getAuth();

    expect(configOf(betterAuth).emailAndPassword?.requireEmailVerification).toBe(false);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining("delivery-disabled"));
    errorSpy.mockRestore();
  });

  it("provisions the first organization after a new user is created", async () => {
    const { getAuth, betterAuth } = await loadAuth();
    const provisioning = await import("@/lib/organization-provisioning");
    const provision = vi.mocked(provisioning.provisionPersonalOrganization);
    getAuth();

    const after = configOf(betterAuth).databaseHooks?.user?.create?.after;
    expect(after).toBeTypeOf("function");

    await after?.({ id: "user_1", name: "Ada Lovelace", email: "ada@esiray.test" });

    expect(provision).toHaveBeenCalledWith({
      id: "user_1",
      name: "Ada Lovelace",
      email: "ada@esiray.test",
    });
  });

  it("does not fail account creation when organization provisioning fails", async () => {
    const { getAuth, betterAuth } = await loadAuth();
    const provisioning = await import("@/lib/organization-provisioning");
    vi.mocked(provisioning.provisionPersonalOrganization).mockResolvedValue(null);
    getAuth();

    const after = configOf(betterAuth).databaseHooks?.user?.create?.after;

    await expect(after?.({ id: "user_1" })).resolves.toBeUndefined();
  });

  it("exposes the instance through the sync proxy", async () => {
    const { auth } = await import("@/lib/auth");

    expect((auth as unknown as { __authInstance: boolean }).__authInstance).toBe(true);
    expect("__authInstance" in auth).toBe(true);
    expect("missingProperty" in auth).toBe(false);
  });

  it("forwards direct calls through the proxy to the instance", async () => {
    const { betterAuth } = await import("better-auth");
    vi.mocked(betterAuth).mockReturnValueOnce(
      Object.assign(() => "instance-answer", { handler: () => "handled" }) as never,
    );
    const { auth } = await import("@/lib/auth");

    expect((auth as unknown as () => string)()).toBe("instance-answer");
    expect("handler" in auth).toBe(true);
  });
});

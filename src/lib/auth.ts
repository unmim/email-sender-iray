import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { admin } from "better-auth/plugins";
import { getDb } from "./db/db";
import { provisionPersonalOrganization } from "./organization-provisioning";
import { isTruthyEnvFlag, readServerEnv } from "./server-env";
import { getEmailDeliveryCapability } from "./email/config";
import { logError } from "./logging";
import {
  deliverPasswordChangedEmail,
  deliverPasswordResetEmail,
  deliverVerificationEmail,
} from "./email/auth-emails";

// Top-level import is safe: in the client environment, the shim creates
// a Proxy that only throws when a property is accessed. Since we defer
// all env access to getAuth(), the Proxy is never touched on the client.
import { env } from "cloudflare:workers";

// Using `any` because betterAuth's return type is config-inferred and
// cannot be generalized without losing type safety at call sites.
let _auth: any = null;

const AUTH_SECRET_PATTERN = /^[0-9a-fA-F]{64}$/;

interface GoogleProviderConfig {
  clientId: string;
  clientSecret: string;
  prompt: "select_account";
}

function resolveGoogleProvider(): GoogleProviderConfig | null {
  const clientId = readServerEnv("GOOGLE_CLIENT_ID");
  const clientSecret = readServerEnv("GOOGLE_CLIENT_SECRET");

  if (!clientId && !clientSecret) return null;

  if (!clientId || !clientSecret) {
    logError(
      "auth.google_sign_in_disabled",
      new Error(
        "Google sign-in is disabled: set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither.",
      ),
    );
    return null;
  }

  return { clientId, clientSecret, prompt: "select_account" };
}

/**
 * The email policy for this deployment.
 *
 * `canDeliver` is the delivery capability: when it is false, ESIray never
 * claims to have sent a message — no verification mail, no reset mail, and no
 * password-reset request is accepted at all (the endpoint stays disabled so
 * no reset token is minted for a message that cannot be delivered).
 *
 * `requireVerification` is the operator switch `REQUIRE_EMAIL_VERIFICATION`.
 * It is refused unless messages can actually be delivered, because requiring
 * verification without delivery locks every new user out of the product.
 */
export interface EmailPolicy {
  canDeliver: boolean;
  requireVerification: boolean;
}

export function resolveEmailPolicy(): EmailPolicy {
  const capability = getEmailDeliveryCapability();
  const canDeliver = capability.enabled;
  const requested = isTruthyEnvFlag(readServerEnv("REQUIRE_EMAIL_VERIFICATION"));

  if (!requested) {
    return { canDeliver, requireVerification: false };
  }

  if (!canDeliver) {
    logError(
      "auth.email_verification_disabled",
      new Error(
        "REQUIRE_EMAIL_VERIFICATION is set but transactional email is not available, so email verification stays disabled — new users would otherwise be locked out. " +
          `Reason: ${capability.reason ?? "unknown"}. ` +
          "Configure the send_email binding and EMAIL_FROM, or unset REQUIRE_EMAIL_VERIFICATION.",
      ),
    );
    return { canDeliver, requireVerification: false };
  }

  return { canDeliver, requireVerification: true };
}

/**
 * Returns the Better Auth instance, lazily initialized on first call.
 * Only called from server contexts (server actions, route handlers, SSR).
 */
export function getAuth(): any {
  if (_auth) return _auth;

  if (!env.BETTER_AUTH_SECRET) {
    throw new Error(
      "BETTER_AUTH_SECRET is not set. Generate a secret and configure it " +
        "as an encrypted variable on the Worker (dashboard or wrangler secret put).",
    );
  }

  if (!AUTH_SECRET_PATTERN.test(env.BETTER_AUTH_SECRET)) {
    throw new Error(
      "BETTER_AUTH_SECRET must be 64 hex characters (32 bytes). " +
        "Generate one with `openssl rand -hex 32` and configure it as an encrypted variable on the Worker.",
    );
  }

  const baseURL = env.BETTER_AUTH_URL || env.NEXT_PUBLIC_APP_URL;
  const trustedOrigins = baseURL ? [baseURL] : undefined;
  const google = resolveGoogleProvider();
  const emailPolicy = resolveEmailPolicy();

  _auth = betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    baseURL,
    trustedOrigins,
    advanced: {
      ipAddress: {
        ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
      },
    },
    database: drizzleAdapter(getDb(), {
      provider: "sqlite",
    }),
    socialProviders: google ? { google } : undefined,
    trustedProviders: ["google"],
    account: {
      accountLinking: {
        enabled: true,
        disableImplicitLinking: true,
      },
    },
    emailAndPassword: {
      enabled: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      requireEmailVerification: emailPolicy.requireVerification,
      ...(emailPolicy.canDeliver
        ? {
            sendResetPassword: async ({ user, url }: { user: { email: string }; url: string }) => {
              await deliverPasswordResetEmail(user.email, url);
            },
          }
        : {}),
      onPasswordReset: async ({ user }: { user: { email: string } }) => {
        await deliverPasswordChangedEmail(user.email);
      },
    },
    emailVerification: {
      sendOnSignUp: emailPolicy.canDeliver,
      sendOnSignIn: emailPolicy.canDeliver,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url }: { user: { email: string }; url: string }) => {
        await deliverVerificationEmail(user.email, url);
      },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
    },
    databaseHooks: {
      user: {
        create: {
          after: async (createdUser: {
            id: string;
            name?: string | null;
            email?: string | null;
          }) => {
            await provisionPersonalOrganization(createdUser);
          },
        },
      },
    },
    plugins: [admin(), nextCookies()],
  });

  return _auth;
}

/**
 * Backward-compatible sync accessor. Proxies property access to the
 * lazily-initialized auth instance. First property access triggers init.
 *
 * The target is a function so `typeof auth !== "function"` checks in
 * better-auth's `toNextJsHandler` resolve correctly, and the `has`
 * trap ensures `"handler" in auth` returns true.
 */
export const auth = new Proxy(function () {} as any, {
  has(_target, prop) {
    return prop in getAuth();
  },
  get(_target, prop) {
    return (getAuth() as any)[prop];
  },
  apply(_target, _thisArg, args) {
    return (getAuth() as any)(...args);
  },
});

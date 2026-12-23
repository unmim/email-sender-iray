import { getEmailDeliveryCapability } from "@/lib/email/config";
import { sha256Hex } from "@/lib/crypto";
import { checkRateLimitWindow, type RateLimitResult } from "@/lib/rate-limit";

/**
 * D1-backed abuse limits for the two unauthenticated auth mutations that cost
 * real resources: account creation and password-reset requests.
 *
 * Better Auth already rate-limits these paths, but its limiter lives in the
 * Worker isolate's memory: a new isolate starts with an empty bucket, so the
 * effective limit is "3 per 10 s per isolate", not per client. These checks
 * use the authoritative `rate_limits` table instead, so the limit holds across
 * isolates and across the whole deployment.
 */

export interface AuthRateLimitPolicy {
  limit: number;
  windowSeconds: number;
}

export const SIGN_UP_IP_POLICY: AuthRateLimitPolicy = { limit: 5, windowSeconds: 600 };
export const SIGN_UP_EMAIL_POLICY: AuthRateLimitPolicy = { limit: 3, windowSeconds: 3600 };
export const PASSWORD_RESET_IP_POLICY: AuthRateLimitPolicy = { limit: 5, windowSeconds: 600 };
export const PASSWORD_RESET_EMAIL_POLICY: AuthRateLimitPolicy = { limit: 3, windowSeconds: 3600 };

export const AUTH_RATE_LIMIT_MESSAGE = "Too many requests. Please try again later.";

const SIGN_UP_PATH = "/sign-up/email";
const PASSWORD_RESET_PATH = "/request-password-reset";

const IP_HEADERS = ["cf-connecting-ip", "x-forwarded-for"] as const;
const MAX_EMAIL_LENGTH = 254;
const UNKNOWN_IP = "unknown";

export type AuthGuardAction = "sign-up" | "password-reset";

const GUARDED_PATHS: ReadonlyArray<{ action: AuthGuardAction; suffix: string }> = [
  { action: "sign-up", suffix: SIGN_UP_PATH },
  { action: "password-reset", suffix: PASSWORD_RESET_PATH },
];

export interface AuthLimitInput {
  clientIp: string | null;
  email: string | null;
}

export function resolveGuardedAction(pathname: string): AuthGuardAction | null {
  const match = GUARDED_PATHS.find((entry) => pathname.endsWith(entry.suffix));
  return match?.action ?? null;
}

export function resolveClientIp(headers: Headers): string | null {
  for (const header of IP_HEADERS) {
    const candidate = headers.get(header)?.split(",")[0]?.trim();
    if (candidate) return candidate;
  }
  return null;
}

/**
 * Returns the blocking result, or `null` when the attempt is allowed.
 *
 * The per-address key is a SHA-256 of the normalized address: the limiter only
 * needs a stable identifier, so the raw address never lands in `rate_limits`.
 */
export async function enforceAuthLimits(
  action: AuthGuardAction,
  input: AuthLimitInput,
  now: number = Date.now(),
): Promise<RateLimitResult | null> {
  const ipPolicy = action === "sign-up" ? SIGN_UP_IP_POLICY : PASSWORD_RESET_IP_POLICY;
  const emailPolicy = action === "sign-up" ? SIGN_UP_EMAIL_POLICY : PASSWORD_RESET_EMAIL_POLICY;

  const byIp = await checkRateLimitWindow(
    `auth-${action}:ip:${input.clientIp ?? UNKNOWN_IP}`,
    ipPolicy,
    now,
  );
  if (!byIp.allowed) return byIp;

  const email = input.email?.trim().toLowerCase();
  if (!email) return null;

  const emailHash = await sha256Hex(email);
  const byEmail = await checkRateLimitWindow(`auth-${action}:email:${emailHash}`, emailPolicy, now);
  return byEmail.allowed ? null : byEmail;
}

export function rateLimitResponse(result: RateLimitResult): Response {
  const retryAfter = String(Math.max(1, Math.ceil(result.retryAfterSeconds)));
  return new Response(JSON.stringify({ message: AUTH_RATE_LIMIT_MESSAGE }), {
    status: 429,
    headers: {
      "content-type": "application/json",
      "retry-after": retryAfter,
      "x-retry-after": retryAfter,
    },
  });
}

async function readEmail(request: Request): Promise<string | null> {
  try {
    const body: unknown = await request.clone().json();
    if (!body || typeof body !== "object") return null;
    const email = (body as { email?: unknown }).email;
    if (typeof email !== "string") return null;
    const normalized = email.trim().toLowerCase();
    if (!normalized || normalized.length > MAX_EMAIL_LENGTH) return null;
    return normalized;
  } catch {
    return null;
  }
}

/**
 * Runs before Better Auth handles the request. Returns a `429` when the
 * attempt is over budget, or `null` to let the request through untouched.
 *
 * Password-reset attempts are not metered while transactional email is
 * unavailable: Better Auth rejects the request outright and mints no token, so
 * a limiter would only spend D1 writes on a request that can do nothing.
 */
export async function guardAuthRequest(
  request: Request,
  now: number = Date.now(),
): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  const action = resolveGuardedAction(pathname);
  if (!action) return null;

  if (action === "password-reset" && !getEmailDeliveryCapability().enabled) return null;

  const blocked = await enforceAuthLimits(
    action,
    { clientIp: resolveClientIp(request.headers), email: await readEmail(request) },
    now,
  );
  return blocked ? rateLimitResponse(blocked) : null;
}

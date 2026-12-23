/**
 * Paddle Billing configuration from environment variables.
 *
 * - PADDLE_ENVIRONMENT: "sandbox" (default) or "live"
 * - PADDLE_API_KEY: API key from the Paddle dashboard (sandbox or live)
 * - PADDLE_WEBHOOK_SECRET: secret from the Paddle webhook destination
 *   (used to verify the Paddle-Signature header)
 *
 * ESIray bills the monthly plan price only: every plan has a hard monthly
 * email cap and sending pauses at it, so there is no overage price and no
 * one-time charge.
 */

import { env } from "cloudflare:workers";

export type PaddleEnvironment = "sandbox" | "live";

export const PADDLE_API_BASE_URLS: Record<PaddleEnvironment, string> = {
  sandbox: "https://sandbox-api.paddle.com",
  live: "https://api.paddle.com",
};

export function getPaddleEnvironment(): PaddleEnvironment {
  const configured = env.PADDLE_ENVIRONMENT?.trim();
  if (!configured) return "sandbox";

  const normalized = configured.toLowerCase();
  if (normalized === "live") return "live";
  if (normalized === "sandbox") return "sandbox";

  throw new Error(
    `PADDLE_ENVIRONMENT must be "sandbox" or "live" (received "${configured}"). ` +
      "An unrecognised value would silently bill the sandbox instead of live billing.",
  );
}

export function getPaddleApiBaseUrl(): string {
  return PADDLE_API_BASE_URLS[getPaddleEnvironment()];
}

export function getPaddleApiKey(): string | null {
  return env.PADDLE_API_KEY ?? null;
}

export function getPaddleWebhookSecret(): string | null {
  return env.PADDLE_WEBHOOK_SECRET ?? null;
}

const PLAN_PRICE_ID_VARS: Record<string, () => string | null> = {
  starter: () => env.PADDLE_PRICE_ID_STARTER ?? null,
  pro: () => env.PADDLE_PRICE_ID_PRO ?? null,
  enterprise: () => env.PADDLE_PRICE_ID_ENTERPRISE ?? null,
};

export const SELF_SERVE_PLAN_SLUGS = Object.keys(PLAN_PRICE_ID_VARS);

export function getPaddlePriceIdForPlanSlug(planSlug: string): string | null {
  const resolver = PLAN_PRICE_ID_VARS[planSlug];
  return resolver ? resolver() : null;
}

export function getPlanSlugForPaddlePriceId(priceId: string): string | null {
  for (const [planSlug, resolver] of Object.entries(PLAN_PRICE_ID_VARS)) {
    if (resolver() === priceId) return planSlug;
  }
  return null;
}

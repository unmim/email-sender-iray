/**
 * Minimal Paddle Billing REST API client (WebCrypto/fetch only — no Node
 * crypto, Workers-compatible).
 *
 * Base URL and API key come from PADDLE_ENVIRONMENT / PADDLE_API_KEY env vars
 * (see src/lib/paddle/config.ts). Sandbox mode (sandbox-api.paddle.com) is the
 * default so local development and tests never hit live billing.
 */

import { getPaddleApiBaseUrl, getPaddleApiKey } from "./config";

export class PaddleApiError extends Error {
  public readonly status: number;
  public readonly body: string;

  constructor(message: string, status: number, body: string) {
    super(message);
    this.name = "PaddleApiError";
    this.status = status;
    this.body = body;
  }
}

const PADDLE_TIMEOUT_MS = 15_000;

interface PaddleEnvelope<T> {
  data: T;
}

export async function paddleRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  const apiKey = getPaddleApiKey();
  if (!apiKey) {
    throw new PaddleApiError("PADDLE_API_KEY is not configured", 0, "");
  }

  let response: Response;
  try {
    response = await fetch(`${getPaddleApiBaseUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(PADDLE_TIMEOUT_MS),
    });
  } catch (error) {
    throw new PaddleApiError(
      `Paddle API ${method} ${path} request failed: ${
        error instanceof Error ? error.message : "network error"
      }`,
      0,
      "",
    );
  }

  const rawBody = await response.text();

  if (!response.ok) {
    throw new PaddleApiError(
      `Paddle API ${method} ${path} failed with ${response.status}`,
      response.status,
      rawBody,
    );
  }

  let parsed: PaddleEnvelope<T>;
  try {
    parsed = JSON.parse(rawBody) as PaddleEnvelope<T>;
  } catch {
    throw new PaddleApiError(
      `Paddle API ${method} ${path} returned a non-JSON body`,
      response.status,
      rawBody,
    );
  }
  return parsed.data;
}

export interface PaddleProduct {
  id: string;
}

export interface PaddlePrice {
  id: string;
}

export interface PaddleTransaction {
  id: string;
  status?: string;
  subscription_id?: string | null;
  checkout?: {
    url?: string;
  };
}

export interface PaddleSubscription {
  id: string;
  status?: string;
  next_billed_at?: string | null;
  scheduled_change?: {
    action?: string;
    effective_at?: string;
    resume_at?: string | null;
  } | null;
}

export async function createPaddleProduct(input: {
  name: string;
  description?: string;
  taxCategory?: string;
}): Promise<PaddleProduct> {
  return paddleRequest<PaddleProduct>("POST", "/products", {
    name: input.name,
    description: input.description,
    tax_category: input.taxCategory ?? "software",
  });
}

export async function createPaddlePrice(input: {
  productId: string;
  description?: string;
  unitPrice: string;
  currencyCode: string;
  billingCycle?: { frequency: number; interval: "month" | "year" } | null;
}): Promise<PaddlePrice> {
  const body: Record<string, unknown> = {
    product_id: input.productId,
    description: input.description,
    unit_price: {
      amount: input.unitPrice,
      currency_code: input.currencyCode,
    },
  };
  if (input.billingCycle) {
    body.billing_cycle = input.billingCycle;
  }
  return paddleRequest<PaddlePrice>("POST", "/prices", body);
}

export async function getPaddleTransaction(transactionId: string): Promise<PaddleTransaction> {
  return paddleRequest<PaddleTransaction>("GET", `/transactions/${transactionId}`);
}

export async function createCheckoutTransaction(input: {
  priceId: string;
  customData: Record<string, unknown>;
}): Promise<PaddleTransaction> {
  return paddleRequest<PaddleTransaction>("POST", "/transactions", {
    items: [{ price_id: input.priceId, quantity: 1 }],
    collection_mode: "automatic",
    custom_data: input.customData,
  });
}

export async function updatePaddleSubscriptionPrice(input: {
  subscriptionId: string;
  priceId: string;
}): Promise<PaddleSubscription> {
  return paddleRequest<PaddleSubscription>("PATCH", `/subscriptions/${input.subscriptionId}`, {
    items: [{ price_id: input.priceId, quantity: 1 }],
    proration_billing_mode: "prorated_immediately",
  });
}

export async function cancelPaddleSubscription(input: {
  subscriptionId: string;
  effectiveFrom: "immediately" | "next_billing_period";
}): Promise<PaddleSubscription> {
  return paddleRequest<PaddleSubscription>(
    "POST",
    `/subscriptions/${input.subscriptionId}/cancel`,
    {
      effective_from: input.effectiveFrom,
    },
  );
}

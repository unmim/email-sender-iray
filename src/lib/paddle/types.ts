/**
 * Paddle Billing webhook event types.
 *
 * These are the subset of Paddle event payloads that ESIray processes.
 * Paddle wraps the payload as `{ event_id, event_type, occurred_at, data }`.
 *
 * Verified against Paddle Billing docs where possible — some event names and
 * the one-time charge transaction shape MUST be re-checked against
 * developer.paddle.com before go-live.
 */

export interface PaddleEvent<TData = Record<string, unknown>> {
  event_id: string;
  event_type: string;
  occurred_at: string;
  data: TData;
}

export interface PaddleSubscriptionItem {
  price?: {
    id?: string;
    unit_price?: {
      amount?: string;
      currency_code?: string;
    };
  };
  quantity?: number;
}

export interface PaddleSubscriptionData {
  id: string;
  status?: string;
  customer_id?: string;
  items?: PaddleSubscriptionItem[];
  current_billing_period?: {
    starts_at?: string;
    ends_at?: string;
  };
  scheduled_change?: {
    action?: string;
    effective_at?: string;
  } | null;
  custom_data?: {
    organizationId?: string;
    planSlug?: string;
    t?: string;
    [key: string]: unknown;
  } | null;
}

export interface PaddleTransactionData {
  id: string;
  subscription_id?: string;
  customer_id?: string;
  status?: string;
  custom_data?: Record<string, unknown> | null;
}

export interface PaddleCheckoutCustomData {
  organizationId: string;
  planSlug: string;
}

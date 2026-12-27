export type EmailUnavailableReason =
  "binding-not-configured" | "sender-not-configured" | "delivery-disabled";

export type EmailDeliveryResult =
  | { status: "sent"; providerMessageId: string | null }
  | { status: "failed"; code: string }
  | { status: "unavailable"; reason: EmailUnavailableReason };

export interface TransactionalEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSendMessage {
  to: string;
  from: string;
  subject: string;
  text: string;
  html: string;
  replyTo?: string;
}

export interface EmailSendBinding {
  send(message: EmailSendMessage): Promise<{ messageId?: string }>;
}

/**
 * The single server-side capability that answers one question:
 * "can ESIray deliver a transactional email right now?".
 *
 * - `configured` — the environment is ready to deliver: the Worker has the
 *   `send_email` binding and a valid sender address.
 * - `enabled` — a message sent right now would actually be delivered:
 *   configured **and** not switched off by the operator kill switch.
 *
 * Every consumer — UI copy, email verification, password reset, invitation
 * mail — reads this object. Nothing re-derives the decision on its own, so
 * flipping the configuration flips every behaviour at once.
 */
export interface EmailDeliveryCapability {
  configured: boolean;
  enabled: boolean;
  provider: "cloudflare-email-service" | null;
  sender: string | null;
  reason: EmailUnavailableReason | null;
  issues: string[];
}

export interface EmailConfig {
  binding: EmailSendBinding | null;
  sender: string | null;
  replyTo: string | null;
  capability: EmailDeliveryCapability;
}

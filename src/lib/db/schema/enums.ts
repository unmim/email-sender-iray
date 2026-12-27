// SQLite does not have native ENUM types.
// All enum columns are stored as TEXT. Validation is enforced at the application layer.

export const PROVIDER_HEALTH_STATUS = ["healthy", "degraded", "down"] as const;
export const ROUTING_MATCH_TYPE = ["domain", "tag", "all"] as const;
export const MESSAGE_STATUS = [
  "scheduled",
  "queued",
  "sending",
  "delivered",
  "bounced",
  "failed",
  "all_providers_failed",
  "pending_reconciliation",
  "cancelled",
] as const;
export const ATTEMPT_STATUS = ["success", "failed", "timeout"] as const;
export const PROVIDER_EVENT_TYPE = [
  "delivered",
  "opened",
  "clicked",
  "bounced",
  "complained",
  "unsubscribed",
] as const;
export const SUBSCRIPTION_STATUS = ["active", "past_due", "canceled", "paused"] as const;
export const PADDLE_EVENT_STATUS = ["received", "processing", "processed", "failed"] as const;
export const DOMAIN_VERIFICATION_STATUS = ["pending", "verified", "failed"] as const;
export const API_KEY_ENVIRONMENT = ["live", "test"] as const;
export const AUDIT_ACTOR_TYPE = ["user", "api_key", "system"] as const;
export const SUPPRESSION_REASON = ["bounced", "complained", "unsubscribed", "manual"] as const;

// Derived union types
export type ProviderHealthStatus = (typeof PROVIDER_HEALTH_STATUS)[number];
export type RoutingMatchType = (typeof ROUTING_MATCH_TYPE)[number];
export type MessageStatus = (typeof MESSAGE_STATUS)[number];
export type AttemptStatus = (typeof ATTEMPT_STATUS)[number];
export type ProviderEventType = (typeof PROVIDER_EVENT_TYPE)[number];
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUS)[number];
export type PaddleEventStatus = (typeof PADDLE_EVENT_STATUS)[number];
export type DomainVerificationStatus = (typeof DOMAIN_VERIFICATION_STATUS)[number];
export type ApiKeyEnvironment = (typeof API_KEY_ENVIRONMENT)[number];
export type AuditActorType = (typeof AUDIT_ACTOR_TYPE)[number];
export type SuppressionReason = (typeof SUPPRESSION_REASON)[number];

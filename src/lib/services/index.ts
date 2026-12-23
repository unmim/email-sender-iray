/**
 * Internal service layer exports.
 *
 * These functions provide database access WITHOUT authentication checks.
 * They are intended for use by the send engine and API routes that
 * authenticate via API keys (not user sessions).
 */

export {
  createSendAttemptInternal,
  updateProviderHealthInternal,
  createProviderEventInternal,
  createSuppressionInternal,
  checkSuppressions,
  updateEmailMessageInternal,
  incrementUsageInternal,
  createAuditLogInternal,
  isFromDomainRegistered,
  claimMessageForProcessingInternal,
  type InternalSendAttemptInput,
  type InternalAuditLogInput,
  type SuppressionCheckResult,
} from "./db";

export {
  recordPaddleEventInternal,
  markPaddleEventInternal,
  setPaddleEventOrganization,
  applySubscriptionEventInternal,
  applySubscriptionStatusInternal,
  findSubscriptionByPaddleIdInternal,
  findSubscriptionByCustomerIdInternal,
  type InternalRecordPaddleEventInput,
  type InternalSubscriptionEventInput,
  type InternalSubscriptionStatusInput,
  type InternalSubscriptionApplyResult,
  type SubscriptionApplyReason,
} from "./paddle";

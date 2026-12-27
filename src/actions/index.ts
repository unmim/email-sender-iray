"use server";

export {
  createOrganization,
  getOrganization,
  listOrganizations,
  updateOrganization,
  deleteOrganization,
} from "./organizations";

export { addMember, getMember, updateMemberRole, removeMember } from "./organization-members";

export {
  createOrganizationInvite,
  type CreatedOrganizationInvite,
  type InviteEmailDelivery,
  getOrganizationInvite,
  getOrganizationInviteByToken,
  type PublicOrganizationInvite,
  type SerializedOrganizationInvite,
  acceptOrganizationInvite,
  revokeOrganizationInvite,
} from "./organization-invites";

export { createApiKey, getApiKey, updateApiKey, revokeApiKey } from "./api-keys";

export {
  createEmailProvider,
  getEmailProvider,
  updateEmailProvider,
  deleteEmailProvider,
  sendProviderTestEmail,
  getProviderQuota,
} from "./email-providers";

export { getProviderHealth, updateProviderHealth } from "./provider-health";

export {
  createRoutingRule,
  getRoutingRule,
  updateRoutingRule,
  deleteRoutingRule,
} from "./routing-rules";

export {
  createEmailMessage,
  getEmailMessage,
  listEmailMessages,
  updateEmailMessage,
  sendDashboardEmail,
  cancelScheduledEmail,
  type DashboardSendResult,
} from "./email-messages";

export {
  createEmailSchedule,
  getEmailSchedule,
  listEmailSchedules,
  updateEmailSchedule,
  deleteEmailSchedule,
  pauseEmailSchedule,
  resumeEmailSchedule,
  getScheduledEmailLimits,
  listAutomationExecutions,
  getAutomationExecution,
  approveAutomationExecution,
  rejectAutomationExecution,
  type SerializedEmailSchedule,
  type SerializedAutomationExecution,
  type ScheduledEmailLimits,
} from "./email-schedules";

export { createSendAttempt, listSendAttempts } from "./send-attempts";

export {
  createRecipientProfile,
  getRecipientProfile,
  listRecipientProfiles,
  updateRecipientProfile,
  deleteRecipientProfile,
  type SerializedRecipientProfile,
} from "./recipient-profiles";

export {
  createProfileAttachment,
  listProfileAttachments,
  deleteProfileAttachment,
  updateProfileAttachmentProviders,
  getAttachmentStorageAvailability,
  type SerializedProfileAttachment,
  type AttachmentStorageAvailability,
} from "./profile-attachments";

export {
  getAiConfig,
  updateAiConfig,
  saveAiApiKey,
  deleteAiApiKey,
  generateAiDraft,
  type SerializedAiConfig,
} from "./ai";

export { createProviderEvent, listProviderEvents } from "./provider-events";

export {
  createWebhookEndpoint,
  getWebhookEndpoint,
  updateWebhookEndpoint,
  deleteWebhookEndpoint,
  rotateWebhookEndpointSecret,
  getWebhookDeliveries,
} from "./webhook-endpoints";

export { createSendingDomain, getSendingDomain, deleteSendingDomain } from "./sending-domains";

export {
  getDomainProviderVerification,
  startDomainProviderVerification,
  checkDomainProviderVerification,
  setDomainProviderVerificationRecords,
} from "./domain-provider-verifications";

export {
  createSuppression,
  getSuppression,
  listSuppressions,
  deleteSuppression,
} from "./suppressions";

export {
  createEmailTemplate,
  getEmailTemplate,
  listEmailTemplates,
  previewEmailTemplate,
  updateEmailTemplate,
  deleteEmailTemplate,
  duplicateEmailTemplate,
  type EmailTemplateList,
  type EmailTemplatePreview,
} from "./email-templates";

export { getUsageLedger, getCurrentUsage } from "./usage-ledger";

export { getOrgDashboardStats } from "./dashboard-stats";

export { getSubscription } from "./subscriptions";

export { startCheckout, cancelSubscriptionAtPeriodEnd } from "./billing";

export { getPlan, listPlans, getPlanEntitlement, type PlanEntitlementView } from "./plans";

export { getProviderCatalogEntry, listProviderCatalog } from "./provider-catalog";

export { getPaddleEvent, listPaddleEvents } from "./paddle-events";

export { getAuditLog, listAuditLogs } from "./audit-logs";

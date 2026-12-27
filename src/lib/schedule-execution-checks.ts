/**
 * Execution-time checks for a recurring schedule.
 *
 * These checks run before every occurrence — from the cron and again when a
 * human approves a generated occurrence. They are deliberately independent
 * of the AI layer: a schedule that does not use AI passes exactly the same
 * gates.
 *
 * The module is loaded by the jobs Worker, so it stays React-free and uses
 * relative imports only.
 */

import type { EmailSchedule } from "./db/schema";
import { checkSuppressions, getCurrentUsageInternal, isFromDomainRegistered } from "./services/db";
import { decryptCredentials } from "./provider-credentials";
import { getAdapter } from "./providers";
import { resolveProviderById } from "./routing";

/**
 * Returns the reason the occurrence must not run, or `null` when it may
 * proceed.
 */
export async function runScheduleExecutionChecks(schedule: EmailSchedule): Promise<string | null> {
  if (!schedule.subject || schedule.subject.trim().length === 0) {
    return "A subject is required for a recurring schedule occurrence";
  }

  let recipients: string[];
  try {
    recipients = JSON.parse(schedule.toAddresses) as string[];
  } catch {
    return "Invalid recipient list";
  }
  if (!Array.isArray(recipients) || recipients.length === 0) {
    return "Invalid recipient list";
  }

  // The plan's included volume is counted per recipient, so the occurrence
  // needs room for every recipient it is addressed to.
  const usage = await getCurrentUsageInternal(schedule.organizationId);
  const includedVolume = usage?.planIncludedVolume ?? 0;
  const usedVolume = usage?.emailsSent ?? 0;
  if (includedVolume > 0 && usedVolume + recipients.length > includedVolume) {
    return "Monthly send quota exhausted — upgrade your plan to send more emails";
  }

  const fromDomainRegistered = await isFromDomainRegistered(
    schedule.organizationId,
    schedule.fromAddress,
  );
  if (!fromDomainRegistered) {
    const fromDomain = schedule.fromAddress.split("@")[1] ?? schedule.fromAddress;
    return (
      `Sender domain '${fromDomain}' is not registered for this organization. ` +
      "Register it under Dashboard → Sending Domains before sending."
    );
  }

  // A suppressed recipient is skipped by the send engine, not fatal for the
  // whole occurrence. Only an occurrence whose every recipient is suppressed
  // is refused — there would be nobody left to deliver to.
  const suppressed = await checkSuppressions(schedule.organizationId, recipients);
  if (suppressed.length > 0 && suppressed.length >= recipients.length) {
    return `Recipients suppressed: ${suppressed.map((s) => s.emailAddress).join(", ")}`;
  }

  if (schedule.emailProviderId) {
    const provider = await resolveProviderById(schedule.organizationId, schedule.emailProviderId);

    if (!provider || !provider.isEnabled) {
      return "Specified email provider is not enabled or not found";
    }

    if (!provider.providerSlug || !getAdapter(provider.providerSlug)) {
      return "No email provider adapter available";
    }

    try {
      if (provider.encryptedCredentials) {
        await decryptCredentials(provider.encryptedCredentials);
      }
    } catch {
      return "Failed to decrypt provider credentials";
    }
  }

  return null;
}

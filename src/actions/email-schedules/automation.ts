import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/db";
import { aiProviderKeys, aiSettings, recipientProfiles } from "@/lib/db/schema";
import { getAiAdapter } from "@/lib/ai";
import { parseAllowedProfileIds } from "@/lib/ai/settings";
import { getOrgPlanLimits } from "@/lib/plan-limits";
import { ActionError } from "../_lib";
import { validateAutomationFields, type AutomationFields } from "./validate";

/**
 * Rejects an automation configuration the executor could never honour.
 *
 * Validation is layered on purpose: the shape rules run without touching the
 * database (so the same rules can be unit-tested and reused), and the
 * availability rules only run once the shape is coherent. The executor still
 * re-verifies everything at execution time — this check exists to fail fast
 * in the dashboard instead of storing a schedule that can only fail later.
 */
export async function assertAutomationConfigurable(
  organizationId: string,
  config: AutomationFields,
): Promise<void> {
  const problems = validateAutomationFields(config);

  if (problems.length === 0) {
    const profileProblem = await checkProfile(organizationId, config.recipientProfileId);
    if (profileProblem) problems.push(profileProblem);
  }

  if (problems.length === 0 && config.aiEnabled === true) {
    const availabilityProblem = await checkAiAvailability(organizationId, config);
    if (availabilityProblem) problems.push(availabilityProblem);
  }

  if (problems.length > 0) {
    throw new ActionError(problems.join(" "), "VALIDATION_ERROR", 400);
  }
}

async function checkProfile(
  organizationId: string,
  recipientProfileId: string | null | undefined,
): Promise<string | null> {
  if (!recipientProfileId) return null;

  const db = getDb();
  const [profile] = await db
    .select({ id: recipientProfiles.id })
    .from(recipientProfiles)
    .where(
      and(
        eq(recipientProfiles.id, recipientProfileId),
        eq(recipientProfiles.organizationId, organizationId),
      ),
    )
    .limit(1);

  return profile ? null : "The selected recipient profile does not exist in this organization.";
}

async function checkAiAvailability(
  organizationId: string,
  config: AutomationFields,
): Promise<string | null> {
  const db = getDb();
  const [settings] = await db
    .select({
      mode: aiSettings.mode,
      provider: aiSettings.provider,
      allowedProfileIds: aiSettings.allowedProfileIds,
    })
    .from(aiSettings)
    .where(eq(aiSettings.organizationId, organizationId))
    .limit(1);

  if (!settings || settings.mode === "disabled") {
    return "AI assistance is disabled for this organization. An admin can enable it in Settings → AI assistant.";
  }

  if (
    settings.mode === "allow" &&
    !parseAllowedProfileIds(settings.allowedProfileIds).includes(config.recipientProfileId ?? "")
  ) {
    return "The selected recipient profile is not on the organization's AI allowlist. An admin can allow it in Settings → AI assistant.";
  }

  const provider = config.aiProvider ?? settings.provider;
  const adapter = getAiAdapter(provider);
  if (!adapter) {
    return `The AI provider "${provider}" is not available.`;
  }

  if (adapter.requiresOwnCredentials) {
    const [key] = await db
      .select({ id: aiProviderKeys.id })
      .from(aiProviderKeys)
      .where(
        and(
          eq(aiProviderKeys.organizationId, organizationId),
          eq(aiProviderKeys.provider, provider),
        ),
      )
      .limit(1);
    if (!key) {
      return `No personal API key is stored for ${adapter.displayName}. Add one in Settings → AI assistant.`;
    }
  }

  const limits = await getOrgPlanLimits(organizationId);
  if (limits.aiRequestsPerDay <= 0) {
    return "AI is not included in your plan.";
  }

  return null;
}

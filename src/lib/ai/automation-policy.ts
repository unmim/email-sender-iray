/**
 * Policy for AI-assisted scheduled automation.
 *
 * Two independent gates decide what happens when an automated occurrence
 * fires, and both are enforced in code — never in a prompt:
 *
 * 1. **Organization policy** (`ai_settings.mode`):
 *    - `disabled` → AI must not run at all; the occurrence fails visibly.
 *    - `ask` → every AI operation needs a human confirmation, so an
 *      unattended occurrence generates a draft and waits for approval.
 *    - `allow` → AI may run unattended, but only for the recipient profiles
 *      on the organization's allowlist.
 * 2. **Automation policy** (`email_schedules.ai_mode`):
 *    - `disabled` → the schedule sends its stored content; AI is not used.
 *    - `ask` → every occurrence waits for an approval before it sends.
 *    - `allow` → the occurrence may send automatically.
 *
 * The effective delivery mode is the **most restrictive** of the two:
 * automatic delivery requires the organization to allow unattended AI *and*
 * the automation to opt in explicitly. Manual approval is therefore the
 * default, and a background job can never bypass either gate.
 */

import { AI_MAX_USER_INSTRUCTION_CHARS } from "./config";
import { isProfileContextKey, type ProfileContextKey } from "./prompts";
import { AI_SETTINGS_PROVIDERS } from "../db/schema/ai-settings";

export const AUTOMATION_AI_MODES = ["disabled", "ask", "allow"] as const;
export type AutomationAiMode = (typeof AUTOMATION_AI_MODES)[number];

export type AutomationDelivery = "static" | "approval" | "automatic" | "blocked";

export interface AutomationPolicyInput {
  aiEnabled: boolean;
  aiMode: string | null | undefined;
  organizationMode: string | null | undefined;
  profileAllowed: boolean;
}

export interface AutomationPolicy {
  delivery: AutomationDelivery;
  requiresApproval: boolean;
  reason: string | null;
}

const STATIC_POLICY: AutomationPolicy = {
  delivery: "static",
  requiresApproval: false,
  reason: null,
};

/**
 * Resolves the effective delivery mode for one occurrence.
 *
 * `blocked` means the occurrence must fail visibly: the reason is shown in
 * the automation run history so the operator knows exactly which gate
 * stopped it.
 */
export function resolveAutomationPolicy(input: AutomationPolicyInput): AutomationPolicy {
  if (!input.aiEnabled) return STATIC_POLICY;

  if (input.aiMode !== "ask" && input.aiMode !== "allow") {
    return {
      delivery: "static",
      requiresApproval: false,
      reason: "AI is disabled for this automation.",
    };
  }

  if (!input.organizationMode || input.organizationMode === "disabled") {
    return {
      delivery: "blocked",
      requiresApproval: false,
      reason: "AI assistance is disabled for this organization.",
    };
  }

  if (input.organizationMode === "allow" && !input.profileAllowed) {
    return {
      delivery: "blocked",
      requiresApproval: false,
      reason:
        "The recipient profile is not on the organization's AI allowlist. An admin can allow it in Settings → AI assistant.",
    };
  }

  if (input.organizationMode === "ask") {
    return {
      delivery: "approval",
      requiresApproval: true,
      reason: "The organization requires confirmation before each AI operation.",
    };
  }

  if (input.aiMode === "ask") {
    return {
      delivery: "approval",
      requiresApproval: true,
      reason: "This automation asks for approval before every send.",
    };
  }

  return { delivery: "automatic", requiresApproval: false, reason: null };
}

/**
 * Parses the stored context-field allowlist. Unknown keys are dropped — a
 * field that is not explicitly approved can never reach the model.
 */
export function parseContextFields(raw: string | null | undefined): ProfileContextKey[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const fields: ProfileContextKey[] = [];
  for (const value of parsed) {
    if (typeof value === "string" && isProfileContextKey(value) && !fields.includes(value)) {
      fields.push(value);
    }
  }
  return fields;
}

export interface AutomationConfigInput {
  aiEnabled: boolean;
  aiMode: string | null | undefined;
  aiProvider: string | null | undefined;
  aiContextFields: string[];
  aiInstruction: string | null | undefined;
  recipientProfileId: string | null | undefined;
}

/**
 * Validates the AI configuration of a schedule.
 *
 * Returns one message per problem; an empty list means the configuration is
 * consistent. The same rules run on create, on update, and (as a defense in
 * depth) at execution time.
 */
export function validateAutomationConfig(input: AutomationConfigInput): string[] {
  const problems: string[] = [];

  if (input.aiMode !== null && input.aiMode !== undefined) {
    if (!(AUTOMATION_AI_MODES as readonly string[]).includes(input.aiMode)) {
      problems.push(`Unknown AI mode "${input.aiMode}".`);
    }
  }

  if (input.aiProvider) {
    if (!(AI_SETTINGS_PROVIDERS as readonly string[]).includes(input.aiProvider)) {
      problems.push(`Unknown AI provider "${input.aiProvider}".`);
    }
  }

  if (input.aiEnabled) {
    if (input.aiMode !== "ask" && input.aiMode !== "allow") {
      problems.push('An AI-enabled schedule needs an AI mode of "ask" or "allow".');
    }
    if (!input.recipientProfileId) {
      problems.push("An AI-enabled schedule needs a recipient profile.");
    }
    if (input.aiContextFields.length === 0) {
      problems.push("Select at least one profile field to include in the AI context.");
    }
    for (const field of input.aiContextFields) {
      if (!isProfileContextKey(field)) {
        problems.push(`Unknown profile field "${field}".`);
      }
    }
  } else if (input.aiMode && input.aiMode !== "disabled") {
    problems.push('Enable AI for this schedule or set the AI mode to "disabled".');
  }

  if (input.aiInstruction && input.aiInstruction.length > AI_MAX_USER_INSTRUCTION_CHARS) {
    problems.push(
      `The AI instruction is over the ${AI_MAX_USER_INSTRUCTION_CHARS}-character limit.`,
    );
  }

  return problems;
}

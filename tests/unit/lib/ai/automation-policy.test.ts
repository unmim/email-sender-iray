import { describe, it, expect } from "vitest";
import {
  AUTOMATION_AI_MODES,
  parseContextFields,
  resolveAutomationPolicy,
  validateAutomationConfig,
} from "@/lib/ai/automation-policy";
import { AI_MAX_USER_INSTRUCTION_CHARS } from "@/lib/ai/config";

describe("resolveAutomationPolicy", () => {
  const BASE = {
    aiEnabled: true,
    aiMode: "allow",
    organizationMode: "allow",
    profileAllowed: true,
  };

  it("keeps a schedule without AI on its stored content", () => {
    expect(resolveAutomationPolicy({ ...BASE, aiEnabled: false })).toMatchObject({
      delivery: "static",
      requiresApproval: false,
      reason: null,
    });
  });

  it("keeps a schedule whose own AI mode is disabled on its stored content", () => {
    const policy = resolveAutomationPolicy({ ...BASE, aiMode: "disabled" });
    expect(policy.delivery).toBe("static");
    expect(policy.reason).toContain("disabled for this automation");
  });

  it("blocks the occurrence when the organization disabled AI", () => {
    const policy = resolveAutomationPolicy({ ...BASE, organizationMode: "disabled" });
    expect(policy.delivery).toBe("blocked");
    expect(policy.requiresApproval).toBe(false);
    expect(policy.reason).toContain("disabled for this organization");
  });

  it("blocks the occurrence when the organization has no settings row", () => {
    expect(resolveAutomationPolicy({ ...BASE, organizationMode: null }).delivery).toBe("blocked");
  });

  it("blocks a profile that is not on the allowlist when the organization allows unattended AI", () => {
    const policy = resolveAutomationPolicy({ ...BASE, profileAllowed: false });
    expect(policy.delivery).toBe("blocked");
    expect(policy.reason).toContain("allowlist");
  });

  it("does not require the allowlist when the organization asks every time", () => {
    const policy = resolveAutomationPolicy({
      ...BASE,
      organizationMode: "ask",
      profileAllowed: false,
    });
    expect(policy.delivery).toBe("approval");
    expect(policy.requiresApproval).toBe(true);
  });

  it("sends automatically only when both the organization and the automation allow it", () => {
    expect(resolveAutomationPolicy(BASE)).toMatchObject({
      delivery: "automatic",
      requiresApproval: false,
      reason: null,
    });
  });

  it("downgrades an automatic automation to approval when the organization asks every time", () => {
    const policy = resolveAutomationPolicy({ ...BASE, organizationMode: "ask" });
    expect(policy.delivery).toBe("approval");
    expect(policy.reason).toContain("confirmation");
  });

  it("requires approval when the automation itself asks", () => {
    const policy = resolveAutomationPolicy({ ...BASE, aiMode: "ask" });
    expect(policy.delivery).toBe("approval");
    expect(policy.reason).toContain("approval before every send");
  });
});

describe("parseContextFields", () => {
  it("returns an empty list for missing or malformed values", () => {
    expect(parseContextFields(null)).toEqual([]);
    expect(parseContextFields(undefined)).toEqual([]);
    expect(parseContextFields("")).toEqual([]);
    expect(parseContextFields("not json")).toEqual([]);
    expect(parseContextFields('{"purpose":"x"}')).toEqual([]);
  });

  it("keeps only known keys once, in order", () => {
    expect(parseContextFields('["tone","instructions","tone","name",42,"purpose"]')).toEqual([
      "tone",
      "instructions",
      "purpose",
    ]);
  });
});

describe("validateAutomationConfig", () => {
  const VALID = {
    aiEnabled: true,
    aiMode: "ask",
    aiProvider: "builtin",
    aiContextFields: ["purpose"],
    aiInstruction: "Write a short weekly update.",
    recipientProfileId: "profile_01",
  };

  it("accepts a complete configuration", () => {
    expect(validateAutomationConfig(VALID)).toEqual([]);
  });

  it("accepts a schedule that does not use AI", () => {
    expect(
      validateAutomationConfig({
        ...VALID,
        aiEnabled: false,
        aiMode: "disabled",
        aiContextFields: [],
        recipientProfileId: null,
      }),
    ).toEqual([]);
  });

  it("requires an AI mode, a profile and at least one context field", () => {
    const problems = validateAutomationConfig({
      ...VALID,
      aiMode: "disabled",
      recipientProfileId: null,
      aiContextFields: [],
    });
    expect(problems).toHaveLength(3);
    expect(problems.join(" ")).toContain("needs an AI mode");
    expect(problems.join(" ")).toContain("needs a recipient profile");
    expect(problems.join(" ")).toContain("at least one profile field");
  });

  it("rejects unknown modes, providers and context fields", () => {
    const problems = validateAutomationConfig({
      ...VALID,
      aiMode: "sometimes",
      aiProvider: "acme-ai",
      aiContextFields: ["purpose", "secrets"],
    });
    expect(problems.join(" ")).toContain('Unknown AI mode "sometimes"');
    expect(problems.join(" ")).toContain('Unknown AI provider "acme-ai"');
    expect(problems.join(" ")).toContain('Unknown profile field "secrets"');
  });

  it("rejects an AI mode on a schedule that does not enable AI", () => {
    expect(validateAutomationConfig({ ...VALID, aiEnabled: false, aiMode: "allow" })).toContain(
      'Enable AI for this schedule or set the AI mode to "disabled".',
    );
  });

  it("rejects an instruction over the limit", () => {
    const problems = validateAutomationConfig({
      ...VALID,
      aiInstruction: "x".repeat(AI_MAX_USER_INSTRUCTION_CHARS + 1),
    });
    expect(problems.join(" ")).toContain(`${AI_MAX_USER_INSTRUCTION_CHARS}-character limit`);
  });

  it("exports the supported automation modes", () => {
    expect(AUTOMATION_AI_MODES).toEqual(["disabled", "ask", "allow"]);
  });
});

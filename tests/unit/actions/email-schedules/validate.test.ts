import { describe, it, expect } from "vitest";
import {
  CreateEmailScheduleSchema,
  parseEmailList,
  isValidEmailList,
  isValidCronExpression,
  isValidTimezone,
  validateCronExpression,
  validateAutomationFields,
} from "@/actions/email-schedules/validate";
import { AI_MAX_USER_INSTRUCTION_CHARS } from "@/lib/ai/config";

const BASE_INPUT = {
  organizationId: "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8",
  name: "Daily digest",
  cronExpression: "0 9 * * *",
  timeZone: "UTC",
  fromAddress: "sender@acme.dev",
  subject: "Daily digest",
};

describe("parseEmailList", () => {
  it("splits, trims, and drops empty entries", () => {
    expect(parseEmailList(" a@acme.dev , b@acme.dev ,, ")).toEqual(["a@acme.dev", "b@acme.dev"]);
  });
});

describe("isValidEmailList", () => {
  it("rejects a malformed address", () => {
    expect(isValidEmailList(["not-an-email"])).toBe(false);
  });

  it("accepts a list of valid addresses", () => {
    expect(isValidEmailList(["a@acme.dev", "b@acme.dev"])).toBe(true);
  });
});

describe("isValidCronExpression", () => {
  it("accepts a standard five-field expression", () => {
    expect(isValidCronExpression("*/15 0 1 * *")).toBe(true);
  });

  it("accepts ranges, lists, and step ranges", () => {
    expect(isValidCronExpression("0 9 * * 1-5")).toBe(true);
    expect(isValidCronExpression("0 9 * * 1,3,5")).toBe(true);
    expect(isValidCronExpression("0 9-17/2 * * *")).toBe(true);
  });

  it("rejects a value outside its field range", () => {
    expect(isValidCronExpression("60 9 * * *")).toBe(false);
  });

  it("rejects a six-field expression", () => {
    expect(isValidCronExpression("0 9 * * * *")).toBe(false);
  });
});

describe("isValidTimezone", () => {
  it("accepts an IANA zone", () => {
    expect(isValidTimezone("Europe/Paris")).toBe(true);
  });

  it("rejects an unknown zone", () => {
    expect(isValidTimezone("Mars/Olympus")).toBe(false);
  });
});

describe("validateCronExpression", () => {
  it("surfaces the parser message for a malformed expression", () => {
    expect(validateCronExpression("nope", "cronExpression")).toEqual({
      valid: false,
      error: "Cron expression must have exactly 5 fields (got 1): nope",
    });
  });

  it("accepts a business-day cadence", () => {
    expect(validateCronExpression("0 9 * * 1-5")).toEqual({ valid: true });
  });
});

describe("CreateEmailScheduleSchema toAddresses", () => {
  it("accepts a comma-separated string and normalizes it to an array", () => {
    const parsed = CreateEmailScheduleSchema.safeParse({
      ...BASE_INPUT,
      toAddresses: "a@acme.dev, b@acme.dev",
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.toAddresses).toEqual(["a@acme.dev", "b@acme.dev"]);
  });

  it("accepts an array of addresses", () => {
    const parsed = CreateEmailScheduleSchema.safeParse({
      ...BASE_INPUT,
      toAddresses: ["a@acme.dev", " b@acme.dev "],
    });

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.toAddresses).toEqual(["a@acme.dev", "b@acme.dev"]);
  });

  it("rejects an empty list", () => {
    const parsed = CreateEmailScheduleSchema.safeParse({ ...BASE_INPUT, toAddresses: [] });
    expect(parsed.success).toBe(false);
  });

  it("rejects a malformed address", () => {
    const parsed = CreateEmailScheduleSchema.safeParse({
      ...BASE_INPUT,
      toAddresses: "not-an-email",
    });
    expect(parsed.success).toBe(false);
  });

  it("rejects more than 50 recipients", () => {
    const addresses = Array.from({ length: 51 }, (_, i) => `user${i}@acme.dev`);
    const parsed = CreateEmailScheduleSchema.safeParse({ ...BASE_INPUT, toAddresses: addresses });
    expect(parsed.success).toBe(false);
  });

  it("defaults status, ai fields, and metadata", () => {
    const parsed = CreateEmailScheduleSchema.parse({ ...BASE_INPUT, toAddresses: "a@acme.dev" });

    expect(parsed.status).toBe("active");
    expect(parsed.aiEnabled).toBe(false);
    expect(parsed.aiMode).toBe("disabled");
    expect(parsed.isTest).toBe(false);
    expect(parsed.metadata).toEqual({});
  });
});

describe("CreateEmailScheduleSchema subject", () => {
  it("rejects a missing subject — every occurrence needs one", () => {
    const { subject: _subject, ...withoutSubject } = BASE_INPUT;
    const parsed = CreateEmailScheduleSchema.safeParse({
      ...withoutSubject,
      toAddresses: ["a@acme.dev"],
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects a whitespace-only subject", () => {
    const parsed = CreateEmailScheduleSchema.safeParse({
      ...BASE_INPUT,
      subject: "   ",
      toAddresses: ["a@acme.dev"],
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects a subject longer than 500 characters", () => {
    const parsed = CreateEmailScheduleSchema.safeParse({
      ...BASE_INPUT,
      subject: "x".repeat(501),
      toAddresses: ["a@acme.dev"],
    });

    expect(parsed.success).toBe(false);
  });

  it("trims surrounding whitespace before the value is stored", () => {
    const parsed = CreateEmailScheduleSchema.parse({
      ...BASE_INPUT,
      subject: "  Daily digest  ",
      toAddresses: ["a@acme.dev"],
    });

    expect(parsed.subject).toBe("Daily digest");
  });

  it("rejects an unknown profile field in the AI context", () => {
    const parsed = CreateEmailScheduleSchema.safeParse({
      ...BASE_INPUT,
      toAddresses: ["a@acme.dev"],
      aiContextFields: ["purpose", "billing_address"],
    });

    expect(parsed.success).toBe(false);
  });

  it("rejects an AI instruction over the character limit", () => {
    const parsed = CreateEmailScheduleSchema.safeParse({
      ...BASE_INPUT,
      toAddresses: ["a@acme.dev"],
      aiInstruction: "x".repeat(AI_MAX_USER_INSTRUCTION_CHARS + 1),
    });

    expect(parsed.success).toBe(false);
  });
});

describe("validateAutomationFields", () => {
  it("accepts the inert defaults", () => {
    expect(
      validateAutomationFields({
        aiEnabled: false,
        aiMode: "disabled",
        aiContextFields: [],
      }),
    ).toEqual([]);
  });

  it("reports every missing piece of an AI-enabled configuration", () => {
    const problems = validateAutomationFields({ aiEnabled: true, aiMode: "ask" });
    expect(problems).toHaveLength(2);
    expect(problems.join(" ")).toContain("recipient profile");
    expect(problems.join(" ")).toContain("profile field");
  });

  it("accepts a complete configuration", () => {
    expect(
      validateAutomationFields({
        aiEnabled: true,
        aiMode: "allow",
        aiProvider: "builtin",
        aiContextFields: ["purpose", "tone"],
        aiInstruction: "Keep it short.",
        recipientProfileId: "profile_01",
      }),
    ).toEqual([]);
  });
});

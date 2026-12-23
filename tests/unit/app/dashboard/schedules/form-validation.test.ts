import { describe, it, expect } from "vitest";
import {
  validateAutomationForm,
  validateScheduleForm,
  type ScheduleFormValues,
} from "@/app/dashboard/schedules/form-validation";

const VALID_FORM: ScheduleFormValues = {
  name: "Weekly digest",
  cronExpression: "0 9 * * 1",
  fromAddress: "news@acme.dev",
  subject: "Weekly digest",
  htmlBody: "<p>Digest</p>",
  textBody: "",
  maxRuns: "",
};

const RECIPIENTS = ["subscriber@example.com"];

describe("validateScheduleForm", () => {
  it("accepts a complete schedule", () => {
    expect(validateScheduleForm(VALID_FORM, RECIPIENTS)).toBeNull();
  });

  it("accepts a text-only body", () => {
    expect(
      validateScheduleForm({ ...VALID_FORM, htmlBody: "", textBody: "Digest" }, RECIPIENTS),
    ).toBeNull();
  });

  it("requires a name", () => {
    expect(validateScheduleForm({ ...VALID_FORM, name: "  " }, RECIPIENTS)).toBe(
      "A schedule name is required.",
    );
  });

  it("rejects a missing from address", () => {
    expect(validateScheduleForm({ ...VALID_FORM, fromAddress: "news" }, RECIPIENTS)).toBe(
      "Enter a valid from address.",
    );
  });

  it("requires at least one recipient", () => {
    expect(validateScheduleForm(VALID_FORM, [])).toBe("Add at least one recipient.");
  });

  it("rejects an invalid recipient", () => {
    expect(validateScheduleForm(VALID_FORM, ["not-an-email"])).toBe(
      "One or more recipient addresses are invalid.",
    );
  });

  it("rejects more than the recipient cap", () => {
    const recipients = Array.from({ length: 51 }, (_, index) => `user${index}@example.com`);
    expect(validateScheduleForm(VALID_FORM, recipients)).toBe(
      "A schedule can target at most 50 recipients.",
    );
  });

  it("requires a body", () => {
    expect(validateScheduleForm({ ...VALID_FORM, htmlBody: "", textBody: "" }, RECIPIENTS)).toBe(
      "Add an HTML body or a text body.",
    );
  });

  it("rejects a non-numeric max runs", () => {
    expect(validateScheduleForm({ ...VALID_FORM, maxRuns: "ten" }, RECIPIENTS)).toBe(
      "Max runs must be a positive whole number.",
    );
    expect(validateScheduleForm({ ...VALID_FORM, maxRuns: "0" }, RECIPIENTS)).toBe(
      "Max runs must be a positive whole number.",
    );
  });

  it("does not require a body when the AI writes each run", () => {
    expect(
      validateScheduleForm({ ...VALID_FORM, htmlBody: "", textBody: "" }, RECIPIENTS, {
        aiEnabled: true,
      }),
    ).toBeNull();
  });
});

describe("validateAutomationForm", () => {
  const VALID_AUTOMATION = {
    aiEnabled: true,
    aiMode: "ask" as const,
    recipientProfileId: "profile_01",
    aiContextFields: ["purpose"],
  };

  it("accepts a schedule that does not use AI", () => {
    expect(
      validateAutomationForm({
        aiEnabled: false,
        aiMode: "disabled",
        recipientProfileId: "",
        aiContextFields: [],
      }),
    ).toBeNull();
  });

  it("requires an AI mode of ask or allow", () => {
    expect(validateAutomationForm({ ...VALID_AUTOMATION, aiMode: "disabled" })).toBe(
      "Choose how this automation should send: with approval, or automatically.",
    );
  });

  it("requires a recipient profile", () => {
    expect(validateAutomationForm({ ...VALID_AUTOMATION, recipientProfileId: "" })).toBe(
      "Choose the recipient profile that provides the AI context.",
    );
  });

  it("requires at least one context field", () => {
    expect(validateAutomationForm({ ...VALID_AUTOMATION, aiContextFields: [] })).toBe(
      "Select at least one profile field to include in the AI context.",
    );
  });

  it("accepts a complete automation", () => {
    expect(validateAutomationForm(VALID_AUTOMATION)).toBeNull();
  });
});

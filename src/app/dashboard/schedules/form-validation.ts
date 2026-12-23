import { EMAIL_REGEX, MAX_RECIPIENTS } from "../email-messages/compose/send-validation";

export interface ScheduleFormValues {
  name: string;
  cronExpression: string;
  fromAddress: string;
  subject: string;
  htmlBody: string;
  textBody: string;
  maxRuns: string;
}

export interface ScheduleFormOptions {
  aiEnabled?: boolean;
}

export function validateScheduleForm(
  values: ScheduleFormValues,
  recipients: string[],
  options: ScheduleFormOptions = {},
): string | null {
  if (!values.name.trim()) return "A schedule name is required.";
  if (!values.cronExpression.trim()) return "A cron expression is required.";
  if (!EMAIL_REGEX.test(values.fromAddress.trim())) return "Enter a valid from address.";
  if (recipients.length === 0) return "Add at least one recipient.";
  if (recipients.length > MAX_RECIPIENTS) {
    return `A schedule can target at most ${MAX_RECIPIENTS} recipients.`;
  }
  if (!recipients.every((email) => EMAIL_REGEX.test(email))) {
    return "One or more recipient addresses are invalid.";
  }
  if (!values.subject.trim()) return "A subject is required.";
  const requiresBody = options.aiEnabled !== true;
  if (requiresBody && !values.htmlBody.trim() && !values.textBody.trim()) {
    return "Add an HTML body or a text body.";
  }

  const maxRuns = values.maxRuns.trim();
  if (maxRuns && (!/^\d+$/.test(maxRuns) || Number(maxRuns) < 1)) {
    return "Max runs must be a positive whole number.";
  }

  return null;
}

export interface AutomationFormValues {
  aiEnabled: boolean;
  aiMode: "disabled" | "ask" | "allow";
  recipientProfileId: string;
  aiContextFields: string[];
}

export function validateAutomationForm(values: AutomationFormValues): string | null {
  if (!values.aiEnabled) return null;
  if (values.aiMode !== "ask" && values.aiMode !== "allow") {
    return "Choose how this automation should send: with approval, or automatically.";
  }
  if (!values.recipientProfileId) {
    return "Choose the recipient profile that provides the AI context.";
  }
  if (values.aiContextFields.length === 0) {
    return "Select at least one profile field to include in the AI context.";
  }
  return null;
}

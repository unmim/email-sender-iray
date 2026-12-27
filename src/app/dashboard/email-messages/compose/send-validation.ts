export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_RECIPIENTS = 50;

export function parseRecipients(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(/[\n,;]+/)) {
    const email = part.trim();
    if (email && !seen.has(email)) seen.add(email);
  }
  return [...seen];
}

interface CanSendDashboardEmailInput {
  hasDomains: boolean;
  fromAddress: string;
  recipients: string[];
  subject: string;
  htmlBody: string;
  textBody: string;
}

export function canSendDashboardEmail(input: CanSendDashboardEmailInput): boolean {
  return (
    input.hasDomains &&
    EMAIL_REGEX.test(input.fromAddress) &&
    input.recipients.length > 0 &&
    input.recipients.length <= MAX_RECIPIENTS &&
    input.recipients.every((email) => EMAIL_REGEX.test(email)) &&
    input.subject.trim().length > 0 &&
    (input.htmlBody.trim().length > 0 || input.textBody.trim().length > 0)
  );
}

export interface OrganizationRow extends Record<string, unknown> {
  id: string;
  name: string;
  role: string;
}

export interface TemplateRow extends Record<string, unknown> {
  id: string;
  name: string;
  subject: string | null;
  htmlBody: string;
  textBody: string | null;
  updatedAt: string | null;
  isSystem: boolean;
}

export const VARIABLE_HELP =
  "{{content}} (required — your message goes here), {{name}} (sender), {{email}} (from address), {{company}} (organization)";

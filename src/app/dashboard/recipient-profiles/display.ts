export interface OrganizationRow extends Record<string, unknown> {
  id: string;
  name: string;
  role: string;
}

export interface ProfileRow extends Record<string, unknown> {
  id: string;
  name: string;
  purpose: string | null;
  preferences: string | null;
  tone: string | null;
  instructions: string | null;
  updatedAt: string;
}

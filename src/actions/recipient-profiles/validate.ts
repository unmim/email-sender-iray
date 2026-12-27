export const PROFILE_NAME_MAX_CHARS = 120;
export const PROFILE_PURPOSE_MAX_CHARS = 500;
export const PROFILE_PREFERENCES_MAX_CHARS = 2000;
export const PROFILE_TONE_MAX_CHARS = 300;
export const PROFILE_INSTRUCTIONS_MAX_CHARS = 2000;

export interface RecipientProfileInput {
  name: string;
  purpose?: string | null;
  preferences?: string | null;
  tone?: string | null;
  instructions?: string | null;
}

export interface ValidatedRecipientProfile {
  name: string;
  purpose: string | null;
  preferences: string | null;
  tone: string | null;
  instructions: string | null;
}

function sanitize(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim();
}

function cleanOptional(
  value: string | null | undefined,
  maxChars: number,
  label: string,
): string | null {
  if (value === null || value === undefined || !value.trim()) return null;
  const cleaned = sanitize(value);
  if (cleaned.length > maxChars) {
    throw new Error(`${label} is over the ${maxChars}-character limit`);
  }
  return cleaned;
}

export function validateRecipientProfileInput(
  input: RecipientProfileInput,
): ValidatedRecipientProfile {
  const name = sanitize(input.name ?? "");
  if (!name) {
    throw new Error("Profile name is required");
  }
  if (name.length > PROFILE_NAME_MAX_CHARS) {
    throw new Error(`Profile name is over the ${PROFILE_NAME_MAX_CHARS}-character limit`);
  }
  return {
    name,
    purpose: cleanOptional(input.purpose, PROFILE_PURPOSE_MAX_CHARS, "Purpose"),
    preferences: cleanOptional(input.preferences, PROFILE_PREFERENCES_MAX_CHARS, "Preferences"),
    tone: cleanOptional(input.tone, PROFILE_TONE_MAX_CHARS, "Tone"),
    instructions: cleanOptional(input.instructions, PROFILE_INSTRUCTIONS_MAX_CHARS, "Instructions"),
  };
}

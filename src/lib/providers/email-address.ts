export interface ParsedEmailAddress {
  name?: string;
  email: string;
}

const DISPLAY_NAME_PATTERN = /^(.*)<\s*([^<>\s@]+@[^<>\s]+)\s*>$/;

export function splitDisplayName(address: string): ParsedEmailAddress {
  const trimmed = address.trim();
  const match = DISPLAY_NAME_PATTERN.exec(trimmed);
  if (!match) {
    return { email: trimmed };
  }
  const name = (match[1] ?? "").trim().replace(/^["']|["']$/g, "");
  const email = (match[2] ?? "").trim();
  return name ? { name, email } : { email };
}

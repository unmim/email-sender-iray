import type { DnsExpectationType, DnsRecordExpectation } from "./types";

const DOMAIN_NAME_PATTERN = /^(?=.{1,253}$)(?!-)[a-z0-9-_]+(\.[a-z0-9-_]+)*\.?$/;

export interface DnsRecordInput {
  type: string;
  name: string;
  value: string;
}

export interface DnsRecordValidationError {
  message: string;
}

/**
 * Normalizes a DNS name for comparison: lower case, without the trailing
 * root dot (`example.com.` and `example.com` are the same name).
 */
export function normalizeDnsName(name: string): string {
  const trimmed = name.trim().toLowerCase();
  return trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
}

/**
 * Decodes a DNS character-string as returned by the DNS-over-HTTPS JSON
 * API. A TXT record may carry several character-strings, which the
 * relevant RFCs define as one concatenated value.
 */
export function decodeDnsCharacterString(raw: string): string {
  const trimmed = raw.trim();
  const segments: string[] = [];
  let index = 0;
  let sawQuotedSegment = false;

  while (index < trimmed.length) {
    if (trimmed[index] !== '"') {
      if (!sawQuotedSegment) return trimmed;
      index += 1;
      continue;
    }

    index += 1;
    let value = "";
    while (index < trimmed.length) {
      const char = trimmed[index];
      if (char === "\\") {
        value += trimmed[index + 1] ?? "";
        index += 2;
        continue;
      }
      if (char === '"') {
        index += 1;
        break;
      }
      value += char;
      index += 1;
    }
    segments.push(value);
    sawQuotedSegment = true;

    while (index < trimmed.length && /\s/.test(trimmed[index] ?? "")) index += 1;
  }

  if (!sawQuotedSegment) return trimmed;
  return segments.join("");
}

/**
 * Compares a published DNS value with the value a provider expects.
 *
 * TXT values are compared case-insensitively because providers display them
 * in different casings; the record itself is still published verbatim, and
 * the DNS provider — not ESIray — is the authority on the record.
 */
export function dnsValueMatches(
  type: DnsExpectationType,
  expected: string,
  found: string,
): boolean {
  if (type === "CNAME") {
    return normalizeDnsName(found) === normalizeDnsName(expected);
  }

  const expectedValue = decodeDnsCharacterString(expected).trim();
  const foundValue = decodeDnsCharacterString(found).trim();
  if (expectedValue === foundValue) return true;
  return expectedValue.toLowerCase() === foundValue.toLowerCase();
}

/**
 * Validates one operator-supplied DNS record.
 *
 * Returns the normalized record or an error message — never throws, so the
 * caller can report every bad row at once.
 */
export function validateDnsRecord(
  input: DnsRecordInput,
): { ok: true; record: DnsRecordExpectation } | { ok: false; error: DnsRecordValidationError } {
  const type = input.type.trim().toUpperCase();
  if (type !== "TXT" && type !== "CNAME") {
    return { ok: false, error: { message: "Record type must be TXT or CNAME" } };
  }

  const name = normalizeDnsName(input.name);
  if (!name) {
    return { ok: false, error: { message: "Record name is required" } };
  }
  if (!DOMAIN_NAME_PATTERN.test(name)) {
    return { ok: false, error: { message: `“${input.name}” is not a valid DNS name` } };
  }

  const value = input.value.trim();
  if (!value) {
    return { ok: false, error: { message: "Record value is required" } };
  }

  return { ok: true, record: { type, name, value } };
}

/**
 * Parses the JSON column that stores the expected DNS records.
 *
 * Unknown or malformed entries are ignored — the column is written by
 * ESIray, but a hand-edited row must not break the verification.
 */
export function parseDnsRecordExpectations(raw: string | null | undefined): DnsRecordExpectation[] {
  if (!raw) return [];

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) return [];

  const records: DnsRecordExpectation[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const candidate = entry as Record<string, unknown>;
    const validation = validateDnsRecord({
      type: typeof candidate.type === "string" ? candidate.type : "",
      name: typeof candidate.name === "string" ? candidate.name : "",
      value: typeof candidate.value === "string" ? candidate.value : "",
    });
    if (validation.ok) records.push(validation.record);
  }

  return records;
}

/** Serializes the expected DNS records for the `dns_records` column. */
export function serializeDnsRecordExpectations(records: DnsRecordExpectation[]): string {
  return JSON.stringify(
    records.map((record) => ({
      type: record.type,
      name: record.name,
      value: record.value,
    })),
  );
}

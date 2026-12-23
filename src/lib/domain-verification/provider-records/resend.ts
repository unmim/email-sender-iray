import type { DnsRecordExpectation, ProviderDomainRecords } from "../types";

const RESEND_API_BASE = "https://api.resend.com";
const REQUEST_TIMEOUT_MS = 10_000;

interface ResendDomainRecord {
  record?: string;
  name?: string;
  type?: string;
  value?: string;
}

interface ResendDomain {
  id?: string;
  name?: string;
  open_tracking?: boolean;
  click_tracking?: boolean;
  records?: ResendDomainRecord[];
}

interface ResendDomainList {
  data?: ResendDomain[];
}

export class ProviderRecordsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderRecordsError";
  }
}

async function resendGet(path: string, apiKey: string): Promise<unknown> {
  const response = await fetch(`${RESEND_API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new ProviderRecordsError(`Resend returned ${response.status} for ${path}`);
  }

  return (await response.json()) as unknown;
}

/**
 * Builds the fully qualified name of a Resend record.
 *
 * Resend returns the SPF and DKIM names relative to the domain ("send",
 * "resend._domainkey") and the tracking record as a full name.
 */
function qualifyRecordName(name: string, domain: string): string {
  const trimmed = name.trim().toLowerCase();
  if (!trimmed) return "";
  if (trimmed === domain || trimmed.endsWith(`.${domain}`)) return trimmed;
  return `${trimmed}.${domain}`;
}

/**
 * Reads the DNS records Resend expects for a sending domain.
 *
 * Resend exposes them on the domain resource (`GET /domains/{id}`); the
 * domain has to exist in the Resend account first — ESIray never creates
 * resources in a provider account on the operator's behalf.
 */
export async function fetchResendDomainRecords(
  domain: string,
  credentials: Record<string, string>,
): Promise<ProviderDomainRecords> {
  const apiKey = credentials.api_key;
  if (!apiKey) {
    throw new ProviderRecordsError("Resend API key not configured");
  }

  const normalized = domain.trim().toLowerCase();
  const list = (await resendGet("/domains", apiKey)) as ResendDomainList;
  const listed = (list.data ?? []).find(
    (entry) => (entry.name ?? "").trim().toLowerCase() === normalized,
  );

  if (!listed?.id) {
    return {
      supported: true,
      records: [],
      instructions: `Add ${normalized} in Resend (Sending → Domains), then start the verification again so ESIray can read the DNS records it expects.`,
    };
  }

  const detail = (await resendGet(`/domains/${listed.id}`, apiKey)) as ResendDomain;
  const trackingEnabled = detail.open_tracking === true || detail.click_tracking === true;

  const records: DnsRecordExpectation[] = [];
  for (const record of detail.records ?? []) {
    const type = (record.type ?? "").toUpperCase();
    if (type !== "TXT" && type !== "CNAME") continue;
    if (record.record === "Tracking" && !trackingEnabled) continue;

    const name = qualifyRecordName(record.name ?? "", normalized);
    const value = (record.value ?? "").trim();
    if (!name || !value) continue;

    records.push({ type, name, value });
  }

  return {
    supported: true,
    records,
    instructions:
      records.length > 0
        ? undefined
        : `Resend did not report any TXT or CNAME records for ${normalized}. Add the domain in Resend and start the verification again.`,
  };
}

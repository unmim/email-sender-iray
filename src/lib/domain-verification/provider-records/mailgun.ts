import type { DnsRecordExpectation, ProviderDomainRecords } from "../types";
import { ProviderRecordsError } from "./resend";

const DEFAULT_ENDPOINT = "https://api.mailgun.net";
const REQUEST_TIMEOUT_MS = 10_000;

interface MailgunDnsRecord {
  name?: string;
  record_type?: string;
  value?: string;
  valid?: string;
  is_active?: boolean;
}

interface MailgunDomainResponse {
  domain?: { name?: string; state?: string };
  sending_dns_records?: MailgunDnsRecord[];
}

/**
 * Reads the DNS records Mailgun expects for a sending domain.
 *
 * Mailgun exposes them on the domain resource
 * (`GET /v4/domains/{name}?h:with_dns=true`); the domain has to exist in the
 * Mailgun account first.
 */
export async function fetchMailgunDomainRecords(
  domain: string,
  credentials: Record<string, string>,
): Promise<ProviderDomainRecords> {
  const apiKey = credentials.api_key;
  if (!apiKey) {
    throw new ProviderRecordsError("Mailgun API key not configured");
  }

  const endpoint = (credentials.endpoint ?? DEFAULT_ENDPOINT).replace(/\/$/, "");
  const normalized = domain.trim().toLowerCase();

  const response = await fetch(
    `${endpoint}/v4/domains/${encodeURIComponent(normalized)}?h:with_dns=true`,
    {
      headers: {
        Authorization: `Basic ${btoa(`api:${apiKey}`)}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    },
  );

  if (response.status === 404) {
    return {
      supported: true,
      records: [],
      instructions: `Add ${normalized} in Mailgun (Sending → Domains), then start the verification again so ESIray can read the DNS records it expects.`,
    };
  }

  if (!response.ok) {
    throw new ProviderRecordsError(`Mailgun returned ${response.status} for /v4/domains`);
  }

  const body = (await response.json()) as MailgunDomainResponse;

  const records: DnsRecordExpectation[] = [];
  for (const record of body.sending_dns_records ?? []) {
    const type = (record.record_type ?? "").toUpperCase();
    if (type !== "TXT" && type !== "CNAME") continue;

    const name = (record.name ?? "").trim().toLowerCase();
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
        : `Mailgun did not report any TXT or CNAME records for ${normalized}. Add the domain in Mailgun and start the verification again.`,
  };
}

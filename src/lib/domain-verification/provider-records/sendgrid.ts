import type { DnsRecordExpectation, ProviderDomainRecords } from "../types";
import { ProviderRecordsError } from "./resend";

const SENDGRID_API_BASE = "https://api.sendgrid.com";
const REQUEST_TIMEOUT_MS = 10_000;

interface SendGridDnsRecord {
  valid?: boolean;
  type?: string;
  host?: string;
  data?: string;
}

interface SendGridDomain {
  id?: number;
  domain?: string;
  subdomain?: string;
  dns?: {
    mail_cname?: SendGridDnsRecord;
    spf?: SendGridDnsRecord;
    dkim1?: SendGridDnsRecord;
    dkim2?: SendGridDnsRecord;
    subdomain_spf?: SendGridDnsRecord;
    domain_spf?: SendGridDnsRecord;
    dkim?: SendGridDnsRecord;
    mail_server?: SendGridDnsRecord;
  };
}

/**
 * The names SendGrid authenticates a domain under.
 *
 * SendGrid stores the base domain and a custom return-path subdomain, so
 * the sending domain is `<subdomain>.<domain>` — but an operator may also
 * have registered the bare domain.
 */
function matchesDomain(entry: SendGridDomain, domain: string): boolean {
  const base = (entry.domain ?? "").trim().toLowerCase();
  const subdomain = (entry.subdomain ?? "").trim().toLowerCase();
  if (!base) return false;
  if (domain === base) return true;
  return subdomain.length > 0 && domain === `${subdomain}.${base}`;
}

function toExpectation(record: SendGridDnsRecord | undefined): DnsRecordExpectation | null {
  const type = (record?.type ?? "").toUpperCase();
  if (type !== "TXT" && type !== "CNAME") return null;

  const name = (record?.host ?? "").trim().toLowerCase();
  const value = (record?.data ?? "").trim();
  if (!name || !value) return null;

  return { type, name, value };
}

/**
 * Reads the DNS records SendGrid expects for a sending domain.
 *
 * SendGrid exposes them on the authenticated-domain resource
 * (`GET /v3/whitelabel/domains`); the domain has to be authenticated in the
 * SendGrid account first.
 */
export async function fetchSendGridDomainRecords(
  domain: string,
  credentials: Record<string, string>,
): Promise<ProviderDomainRecords> {
  const apiKey = credentials.api_key;
  if (!apiKey) {
    throw new ProviderRecordsError("SendGrid API key not configured");
  }

  const normalized = domain.trim().toLowerCase();

  const response = await fetch(`${SENDGRID_API_BASE}/v3/whitelabel/domains`, {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new ProviderRecordsError(
      `SendGrid returned ${response.status} for /v3/whitelabel/domains`,
    );
  }

  const entries = (await response.json()) as SendGridDomain[];
  const entry = (Array.isArray(entries) ? entries : []).find((candidate) =>
    matchesDomain(candidate, normalized),
  );

  if (!entry) {
    return {
      supported: true,
      records: [],
      instructions: `Authenticate ${normalized} in SendGrid (Settings → Sender Auth → Domain Authentication), then start the verification again so ESIray can read the DNS records it expects.`,
    };
  }

  const records: DnsRecordExpectation[] = [];
  for (const record of [
    entry.dns?.mail_cname,
    entry.dns?.spf,
    entry.dns?.dkim1,
    entry.dns?.dkim2,
    entry.dns?.subdomain_spf,
    entry.dns?.domain_spf,
    entry.dns?.dkim,
  ]) {
    const expectation = toExpectation(record);
    if (expectation) records.push(expectation);
  }

  const notes: string[] = [];
  const mailServer = entry.dns?.mail_server;
  if (mailServer?.host && mailServer.data) {
    notes.push(
      `SendGrid also asks for an MX record that ESIray cannot check: name "${mailServer.host}", value "${mailServer.data}".`,
    );
  }

  if (records.length === 0) {
    notes.unshift(
      `SendGrid did not report any TXT or CNAME records for ${normalized}. Authenticate the domain in SendGrid and start the verification again.`,
    );
  }

  return {
    supported: true,
    records,
    instructions: notes.length > 0 ? notes.join(" ") : undefined,
  };
}

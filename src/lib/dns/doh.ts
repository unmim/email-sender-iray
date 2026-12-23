/**
 * DNS-over-HTTPS client.
 *
 * Cloudflare Workers has no DNS resolver API, so DNS questions are asked
 * over the DNS-over-HTTPS JSON endpoint (https://cloudflare-dns.com/dns-query),
 * which answers with the same response format as `dig +json`.
 *
 * The endpoint is a fixed, first-party Cloudflare host — no customer input
 * reaches the URL except the encoded query name and the record type.
 */

export type DnsRecordType = "A" | "AAAA" | "CNAME" | "TXT";

const DNS_OVER_HTTPS_ENDPOINT = "https://cloudflare-dns.com/dns-query";
const DNS_LOOKUP_TIMEOUT_MS = 3000;

const RECORD_TYPE_NUMBERS: Record<DnsRecordType, number> = {
  A: 1,
  CNAME: 5,
  TXT: 16,
  AAAA: 28,
};

interface DnsJsonAnswer {
  type?: number;
  data?: string;
}

interface DnsJsonResponse {
  Status?: number;
  Answer?: DnsJsonAnswer[];
}

export type DnsQueryResult =
  { ok: true; status: number; records: string[] } | { ok: false; reason: "unavailable" };

/**
 * Asks the resolver for the records of one name and type.
 *
 * A non-zero DNS status (NXDOMAIN, SERVFAIL, ...) is returned as a
 * successful query with the raw status so the caller can decide what it
 * means; only a transport or parse failure is reported as unavailable.
 */
export async function queryDnsRecords(name: string, type: DnsRecordType): Promise<DnsQueryResult> {
  let response: Response;
  try {
    response = await fetch(
      `${DNS_OVER_HTTPS_ENDPOINT}?name=${encodeURIComponent(name)}&type=${type}`,
      {
        headers: { accept: "application/dns-json" },
        signal: AbortSignal.timeout(DNS_LOOKUP_TIMEOUT_MS),
      },
    );
  } catch {
    return { ok: false, reason: "unavailable" };
  }

  if (!response.ok) return { ok: false, reason: "unavailable" };

  let body: DnsJsonResponse;
  try {
    body = (await response.json()) as DnsJsonResponse;
  } catch {
    return { ok: false, reason: "unavailable" };
  }

  const status = typeof body.Status === "number" ? body.Status : 1;
  if (status !== 0) return { ok: true, status, records: [] };

  const recordType = RECORD_TYPE_NUMBERS[type];
  const records = (body.Answer ?? [])
    .filter((answer) => answer.type === recordType && typeof answer.data === "string")
    .map((answer) => answer.data as string);

  return { ok: true, status, records };
}

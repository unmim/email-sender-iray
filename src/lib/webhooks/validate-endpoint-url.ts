import { queryDnsRecords } from "@/lib/dns/doh";

export interface EndpointUrlValidation {
  ok: boolean;
  reason?: string;
  transient?: boolean;
}

export interface ValidateEndpointUrlOptions {
  allowLocalhost?: boolean;
  resolveHost?: HostResolver;
}

export type HostResolver = (hostname: string) => Promise<string[] | null>;

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function isPrivateIpv4(hostname: string): boolean {
  const match = IPV4_PATTERN.exec(hostname);
  if (!match) return false;
  const octets = match.slice(1, 5).map(Number);
  if (octets.some((octet) => octet > 255)) return false;
  const [a, b] = octets as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isPrivateIpv6(hostname: string): boolean {
  const bare =
    hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;
  const lower = bare.toLowerCase();
  if (lower === "::1" || lower === "::") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true;
  if (
    lower.startsWith("fe8") ||
    lower.startsWith("fe9") ||
    lower.startsWith("fea") ||
    lower.startsWith("feb")
  ) {
    return true;
  }
  if (lower.startsWith("::ffff:")) {
    const rest = lower.slice(7);
    if (rest.includes(".")) return isPrivateIpv4(rest);
    const parts = rest.split(":");
    if (parts.length === 2) {
      const hi = Number.parseInt(parts[0] ?? "", 16);
      const lo = Number.parseInt(parts[1] ?? "", 16);
      if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
        return isPrivateIpv4([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff].join("."));
      }
    }
  }
  return false;
}

function isIpLiteral(hostname: string): boolean {
  return IPV4_PATTERN.test(hostname) || (hostname.startsWith("[") && hostname.endsWith("]"));
}

function isPrivateAddress(address: string): boolean {
  return isPrivateIpv4(address) || isPrivateIpv6(address);
}

/**
 * Resolves the A and AAAA records of a hostname.
 *
 * `null` means the resolver could not answer (transport failure or SERVFAIL)
 * and the caller must treat the result as transient; an empty array means the
 * name does not exist.
 */
async function queryDnsJson(hostname: string, type: "A" | "AAAA"): Promise<string[] | null> {
  const result = await queryDnsRecords(hostname, type);
  if (!result.ok) return null;
  if (result.status === 2) return null;
  if (result.status !== 0) return [];
  return result.records;
}

export async function resolvePublicAddresses(hostname: string): Promise<string[] | null> {
  const [ipv4, ipv6] = await Promise.all([
    queryDnsJson(hostname, "A"),
    queryDnsJson(hostname, "AAAA"),
  ]);
  if (ipv4 === null || ipv6 === null) return null;
  return [...ipv4, ...ipv6];
}

export function validateEndpointUrl(
  raw: string,
  options: ValidateEndpointUrlOptions = {},
): EndpointUrlValidation {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, reason: "must be a valid URL" };
  }

  const hostname = url.hostname.toLowerCase();
  const allowLocalhost = options.allowLocalhost === true;

  if (url.protocol === "http:") {
    if (!allowLocalhost || !LOCAL_HOSTS.has(hostname)) {
      return {
        ok: false,
        reason: "must use https:// (http:// is allowed only for localhost during development)",
      };
    }
    return { ok: true };
  }

  if (url.protocol !== "https:") {
    return {
      ok: false,
      reason: "must use https:// (http:// is allowed only for localhost during development)",
    };
  }

  if (isPrivateAddress(hostname)) {
    return {
      ok: false,
      reason: "must not target a private or internal network address",
    };
  }

  return { ok: true };
}

export async function validateEndpointUrlWithDns(
  raw: string,
  options: ValidateEndpointUrlOptions = {},
): Promise<EndpointUrlValidation> {
  const literal = validateEndpointUrl(raw, options);
  if (!literal.ok) return literal;

  const hostname = new URL(raw).hostname.toLowerCase();
  if (LOCAL_HOSTS.has(hostname) || isIpLiteral(hostname)) return literal;

  const resolveHost = options.resolveHost ?? resolvePublicAddresses;
  const addresses = await resolveHost(hostname);
  if (addresses === null) {
    return {
      ok: false,
      reason: "could not be resolved",
      transient: true,
    };
  }
  if (addresses.length === 0) {
    return { ok: false, reason: "did not resolve to a public address" };
  }
  if (addresses.some(isPrivateAddress)) {
    return {
      ok: false,
      reason: "must not target a private or internal network address",
    };
  }
  return { ok: true };
}

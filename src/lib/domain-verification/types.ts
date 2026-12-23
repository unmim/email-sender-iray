/**
 * Types for the sending-domain DNS verification workflow.
 *
 * A provider (or the operator, when the provider has no records API) states
 * which DNS records a sending domain must publish; ESIray resolves those
 * records over DNS-over-HTTPS and compares them with what is published.
 */

/** The DNS record types a provider can ask for. */
export type DnsExpectationType = "TXT" | "CNAME";

/** One DNS record a sending domain must publish. */
export interface DnsRecordExpectation {
  /** The record type. */
  type: DnsExpectationType;
  /** The record name (host), e.g. `resend._domainkey.example.com`. */
  name: string;
  /** The value the record must carry. */
  value: string;
}

/**
 * What a provider knows about the DNS records of a sending domain.
 *
 * `supported` is false for providers that do not expose their DNS records
 * through an API — the operator then pastes the records the provider
 * dashboard shows, and ESIray still verifies them automatically.
 */
export interface ProviderDomainRecords {
  supported: boolean;
  records: DnsRecordExpectation[];
  /** What the operator has to do when the provider has no records API. */
  instructions?: string;
}

/** The state of one expected record after a DNS check. */
export type DomainVerificationRecordState = "matched" | "mismatched" | "missing";

export interface DomainVerificationRecordResult {
  type: DnsExpectationType;
  name: string;
  expected: string;
  /** The values the resolver returned for the record. */
  found: string[];
  state: DomainVerificationRecordState;
}

export interface DomainVerificationCheckResult {
  /** `verified` — every expected record matched; `failed` — a value differs. */
  status: "verified" | "pending" | "failed";
  records: DomainVerificationRecordResult[];
  checkedAt: string;
  /** True when the resolver itself could not be reached (a transient fault). */
  resolverError: boolean;
}

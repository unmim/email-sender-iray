import { queryDnsRecords, type DnsRecordType } from "@/lib/dns/doh";
import { dnsValueMatches } from "./records";
import type {
  DomainVerificationCheckResult,
  DomainVerificationRecordResult,
  DnsRecordExpectation,
} from "./types";

export type DnsResolver = (
  name: string,
  type: DnsRecordType,
) => Promise<Awaited<ReturnType<typeof queryDnsRecords>>>;

export interface CheckDomainDnsRecordsOptions {
  /** Injectable clock so the check timestamp is deterministic in tests. */
  now?: number;
  /** Injectable resolver so the check never touches the network in tests. */
  resolve?: DnsResolver;
}

async function checkRecord(
  record: DnsRecordExpectation,
  resolve: DnsResolver,
): Promise<{ result: DomainVerificationRecordResult; resolverError: boolean }> {
  const answer = await resolve(record.name, record.type as DnsRecordType);

  if (!answer.ok) {
    return {
      resolverError: true,
      result: {
        type: record.type,
        name: record.name,
        expected: record.value,
        found: [],
        state: "missing",
      },
    };
  }

  const found = answer.records;
  const matched = found.some((value) => dnsValueMatches(record.type, record.value, value));

  return {
    resolverError: false,
    result: {
      type: record.type,
      name: record.name,
      expected: record.value,
      found,
      state: matched ? "matched" : found.length > 0 ? "mismatched" : "missing",
    },
  };
}

/**
 * Checks the expected DNS records of a sending domain.
 *
 * The status is deliberately conservative:
 *
 * - `verified` — every expected record carries the expected value.
 * - `failed` — a record exists but carries a different value (a real
 *   misconfiguration the operator has to fix).
 * - `pending` — a record has not propagated yet, there is nothing to check,
 *   or the resolver itself could not be reached (a transient fault must not
 *   be recorded as a misconfiguration).
 */
export async function checkDomainDnsRecords(
  records: DnsRecordExpectation[],
  options: CheckDomainDnsRecordsOptions = {},
): Promise<DomainVerificationCheckResult> {
  const checkedAt = new Date(options.now ?? Date.now()).toISOString();
  const resolve = options.resolve ?? queryDnsRecords;

  if (records.length === 0) {
    return { status: "pending", records: [], checkedAt, resolverError: false };
  }

  const results: DomainVerificationRecordResult[] = [];
  let resolverError = false;

  for (const record of records) {
    const checked = await checkRecord(record, resolve);
    resolverError = resolverError || checked.resolverError;
    results.push(checked.result);
  }

  if (resolverError) {
    return { status: "pending", records: results, checkedAt, resolverError: true };
  }

  const allMatched = results.every((entry) => entry.state === "matched");
  const anyMismatch = results.some((entry) => entry.state === "mismatched");

  return {
    status: allMatched ? "verified" : anyMismatch ? "failed" : "pending",
    records: results,
    checkedAt,
    resolverError: false,
  };
}

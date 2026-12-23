import { describe, it, expect, vi } from "vitest";
import { checkDomainDnsRecords, type DnsResolver } from "@/lib/domain-verification/check";
import type { DnsRecordExpectation } from "@/lib/domain-verification/types";

const SPF_RECORD: DnsRecordExpectation = {
  type: "TXT",
  name: "example.com",
  value: "v=spf1 include:example.net ~all",
};

const DKIM_RECORD: DnsRecordExpectation = {
  type: "CNAME",
  name: "resend._domainkey.example.com",
  value: "target.example.net",
};

type Resolver = DnsResolver;

function resolverReturning(answers: Record<string, string[]>): Resolver {
  return vi.fn(async (name: string) => ({
    ok: true as const,
    status: 0,
    records: answers[name] ?? [],
  }));
}

describe("checkDomainDnsRecords", () => {
  it("reports pending when there is nothing to check", async () => {
    const result = await checkDomainDnsRecords([], { now: 1_700_000_000_000 });

    expect(result).toEqual({
      status: "pending",
      records: [],
      checkedAt: "2023-11-14T22:13:20.000Z",
      resolverError: false,
    });
  });

  it("verifies the domain when every record matches", async () => {
    const resolve = resolverReturning({
      "example.com": ['"v=spf1 include:example.net ~all"'],
      "resend._domainkey.example.com": ["target.example.net"],
    });

    const result = await checkDomainDnsRecords([SPF_RECORD, DKIM_RECORD], { resolve });

    expect(result.status).toBe("verified");
    expect(result.resolverError).toBe(false);
    expect(result.records.map((entry) => entry.state)).toEqual(["matched", "matched"]);
  });

  it("fails the domain when a published record carries a different value", async () => {
    const resolve = resolverReturning({
      "example.com": ['"v=spf1 include:other.net ~all"'],
    });

    const result = await checkDomainDnsRecords([SPF_RECORD], { resolve });

    expect(result.status).toBe("failed");
    expect(result.records[0]?.state).toBe("mismatched");
    expect(result.records[0]?.found).toEqual(['"v=spf1 include:other.net ~all"']);
  });

  it("keeps the domain pending when a record is not published yet", async () => {
    const resolve = resolverReturning({});

    const result = await checkDomainDnsRecords([SPF_RECORD], { resolve });

    expect(result.status).toBe("pending");
    expect(result.records[0]?.state).toBe("missing");
  });

  it("reports a resolver failure as pending instead of a misconfiguration", async () => {
    const resolve = vi.fn(async () => ({ ok: false as const, reason: "unavailable" as const }));

    const result = await checkDomainDnsRecords([SPF_RECORD], { resolve });

    expect(result.status).toBe("pending");
    expect(result.resolverError).toBe(true);
  });

  it("keeps the domain pending when only one of the records could not be resolved", async () => {
    const resolve = vi.fn(async (name: string) =>
      name === SPF_RECORD.name
        ? { ok: true as const, status: 0, records: ['"v=spf1 include:example.net ~all"'] }
        : { ok: false as const, reason: "unavailable" as const },
    );

    const result = await checkDomainDnsRecords([SPF_RECORD, DKIM_RECORD], { resolve });

    expect(result.status).toBe("pending");
    expect(result.resolverError).toBe(true);
    expect(result.records[0]?.state).toBe("matched");
    expect(result.records[1]?.state).toBe("missing");
  });

  it("resolves each expected record once", async () => {
    const resolve = resolverReturning({});

    await checkDomainDnsRecords([SPF_RECORD, DKIM_RECORD], { resolve });

    expect(resolve).toHaveBeenCalledTimes(2);
    expect(resolve).toHaveBeenCalledWith(SPF_RECORD.name, "TXT");
    expect(resolve).toHaveBeenCalledWith(DKIM_RECORD.name, "CNAME");
  });
});

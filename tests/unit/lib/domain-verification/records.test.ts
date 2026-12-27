import { describe, it, expect } from "vitest";
import {
  decodeDnsCharacterString,
  dnsValueMatches,
  normalizeDnsName,
  parseDnsRecordExpectations,
  serializeDnsRecordExpectations,
  validateDnsRecord,
} from "@/lib/domain-verification/records";

describe("normalizeDnsName", () => {
  it("lower cases the name and drops the root dot", () => {
    expect(normalizeDnsName("  Resend._DomainKey.Example.COM. ")).toBe(
      "resend._domainkey.example.com",
    );
  });
});

describe("decodeDnsCharacterString", () => {
  it("unwraps a quoted TXT value", () => {
    expect(decodeDnsCharacterString('"v=spf1 include:example.com ~all"')).toBe(
      "v=spf1 include:example.com ~all",
    );
  });

  it("joins the character-strings of a multi-part TXT value", () => {
    expect(decodeDnsCharacterString('"part-one" "part-two"')).toBe("part-onepart-two");
  });

  it("keeps an unquoted value as it is", () => {
    expect(decodeDnsCharacterString("target.example.net")).toBe("target.example.net");
  });
});

describe("dnsValueMatches", () => {
  it("matches a CNAME regardless of the trailing dot and the case", () => {
    expect(dnsValueMatches("CNAME", "target.example.net", "Target.Example.Net.")).toBe(true);
  });

  it("does not match a CNAME with a different target", () => {
    expect(dnsValueMatches("CNAME", "target.example.net", "other.example.net")).toBe(false);
  });

  it("matches a TXT value regardless of the case", () => {
    expect(
      dnsValueMatches(
        "TXT",
        '"V=SPF1 include:example.com ~all"',
        '"v=spf1 include:example.com ~all"',
      ),
    ).toBe(true);
  });

  it("matches a TXT value published with different quoting", () => {
    expect(
      dnsValueMatches(
        "TXT",
        "v=spf1 include:example.com ~all",
        '"v=spf1 include:example.com ~all"',
      ),
    ).toBe(true);
  });

  it("does not match a TXT value with different content", () => {
    expect(
      dnsValueMatches("TXT", "v=spf1 include:example.com ~all", '"v=spf1 include:other.com ~all"'),
    ).toBe(false);
  });
});

describe("validateDnsRecord", () => {
  it("accepts a TXT record and normalizes it", () => {
    const result = validateDnsRecord({
      type: "txt",
      name: " Example.COM. ",
      value: " v=spf1 ",
    });

    expect(result).toEqual({
      ok: true,
      record: { type: "TXT", name: "example.com", value: "v=spf1" },
    });
  });

  it("accepts a CNAME record", () => {
    const result = validateDnsRecord({
      type: "CNAME",
      name: "resend._domainkey.example.com",
      value: "target.example.net",
    });

    expect(result.ok).toBe(true);
  });

  it("rejects an unsupported record type", () => {
    const result = validateDnsRecord({
      type: "MX",
      name: "example.com",
      value: "mail.example.com",
    });

    expect(result.ok).toBe(false);
  });

  it("rejects a missing name", () => {
    const result = validateDnsRecord({ type: "TXT", name: " ", value: "value" });

    expect(result.ok).toBe(false);
  });

  it("rejects a name that is not a DNS name", () => {
    const result = validateDnsRecord({ type: "TXT", name: "not a domain", value: "value" });

    expect(result.ok).toBe(false);
  });

  it("rejects a missing value", () => {
    const result = validateDnsRecord({ type: "TXT", name: "example.com", value: "  " });

    expect(result.ok).toBe(false);
  });
});

describe("parseDnsRecordExpectations", () => {
  it("returns an empty list for a missing column", () => {
    expect(parseDnsRecordExpectations(null)).toEqual([]);
    expect(parseDnsRecordExpectations(undefined)).toEqual([]);
    expect(parseDnsRecordExpectations("")).toEqual([]);
  });

  it("returns an empty list for malformed JSON", () => {
    expect(parseDnsRecordExpectations("{not json")).toEqual([]);
  });

  it("returns an empty list when the column does not hold an array", () => {
    expect(parseDnsRecordExpectations('{"type":"TXT"}')).toEqual([]);
  });

  it("skips malformed entries but keeps the valid ones", () => {
    const raw = JSON.stringify([
      { type: "TXT", name: "example.com", value: "v=spf1" },
      { type: "MX", name: "example.com", value: "mail.example.com" },
      { name: "example.com" },
      "not an object",
    ]);

    expect(parseDnsRecordExpectations(raw)).toEqual([
      { type: "TXT", name: "example.com", value: "v=spf1" },
    ]);
  });
});

describe("serializeDnsRecordExpectations", () => {
  it("round-trips the records", () => {
    const records = [
      { type: "TXT" as const, name: "example.com", value: "v=spf1" },
      { type: "CNAME" as const, name: "alias.example.com", value: "target.example.net" },
    ];

    const serialized = serializeDnsRecordExpectations(records);

    expect(JSON.parse(serialized)).toEqual(records);
    expect(parseDnsRecordExpectations(serialized)).toEqual(records);
  });
});

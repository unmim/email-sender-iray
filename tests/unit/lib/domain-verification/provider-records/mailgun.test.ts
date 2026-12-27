import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchMailgunDomainRecords } from "@/lib/domain-verification/provider-records/mailgun";
import { fakeMailgunApiKey } from "../../../../helpers/fake-keys";

const API_KEY = fakeMailgunApiKey("domain");

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe("fetchMailgunDomainRecords", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the TXT and CNAME records Mailgun expects", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        domain: { name: "example.com", state: "active" },
        sending_dns_records: [
          { name: "example.com", record_type: "TXT", value: "v=spf1 include:mailgun.org ~all" },
          { name: "k1._domainkey.example.com", record_type: "CNAME", value: "target1.net" },
          { name: "k2._domainkey.example.com", record_type: "CNAME", value: "target2.net" },
          { name: "example.com", record_type: "MX", value: "mxa.mailgun.org" },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchMailgunDomainRecords("example.com", { api_key: API_KEY });

    expect(result.supported).toBe(true);
    expect(result.records).toEqual([
      { type: "TXT", name: "example.com", value: "v=spf1 include:mailgun.org ~all" },
      { type: "CNAME", name: "k1._domainkey.example.com", value: "target1.net" },
      { type: "CNAME", name: "k2._domainkey.example.com", value: "target2.net" },
    ]);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.mailgun.net/v4/domains/example.com?h:with_dns=true");
    const authorization = (init.headers as Record<string, string>).Authorization;
    expect(authorization?.startsWith("Basic ")).toBe(true);
    expect(atob(authorization?.slice("Basic ".length) ?? "")).toBe(`api:${API_KEY}`);
  });

  it("uses the configured Mailgun endpoint", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ sending_dns_records: [] }));
    vi.stubGlobal("fetch", fetchMock);

    await fetchMailgunDomainRecords("example.com", {
      api_key: API_KEY,
      endpoint: "https://api.eu.mailgun.net/",
    });

    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe("https://api.eu.mailgun.net/v4/domains/example.com?h:with_dns=true");
  });

  it("tells the operator to add the domain when it is unknown to Mailgun", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, false, 404)));

    const result = await fetchMailgunDomainRecords("example.com", { api_key: API_KEY });

    expect(result.supported).toBe(true);
    expect(result.records).toEqual([]);
    expect(result.instructions).toContain("Add example.com in Mailgun");
  });

  it("throws when the API key is missing", async () => {
    await expect(fetchMailgunDomainRecords("example.com", {})).rejects.toThrow(
      "Mailgun API key not configured",
    );
  });

  it("throws when the Mailgun API answers with an error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, false, 500)));

    await expect(fetchMailgunDomainRecords("example.com", { api_key: API_KEY })).rejects.toThrow(
      "Mailgun returned 500",
    );
  });
});

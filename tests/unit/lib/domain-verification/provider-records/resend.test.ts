import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchResendDomainRecords } from "@/lib/domain-verification/provider-records/resend";
import { fakeResendApiKey } from "../../../../helpers/fake-keys";

const API_KEY = fakeResendApiKey("domain");

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe("fetchResendDomainRecords", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the SPF and DKIM records Resend expects", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ data: [{ id: "dom_1", name: "example.com" }] }));
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        id: "dom_1",
        name: "example.com",
        records: [
          {
            record: "SPF",
            name: "send",
            type: "TXT",
            value: '"v=spf1 include:amazonses.com ~all"',
          },
          {
            record: "DKIM",
            name: "resend._domainkey",
            type: "CNAME",
            value: "target.example.net",
          },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchResendDomainRecords("example.com", { api_key: API_KEY });

    expect(result.supported).toBe(true);
    expect(result.records).toEqual([
      { type: "TXT", name: "send.example.com", value: '"v=spf1 include:amazonses.com ~all"' },
      {
        type: "CNAME",
        name: "resend._domainkey.example.com",
        value: "target.example.net",
      },
    ]);
    expect(result.instructions).toBeUndefined();

    const [listUrl, listInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(listUrl).toBe("https://api.resend.com/domains");
    expect((listInit.headers as Record<string, string>).Authorization).toBe(`Bearer ${API_KEY}`);

    const [detailUrl] = fetchMock.mock.calls[1] as [string];
    expect(detailUrl).toBe("https://api.resend.com/domains/dom_1");
  });

  it("keeps the tracking record when tracking is enabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ data: [{ id: "dom_1", name: "example.com" }] }))
        .mockResolvedValueOnce(
          jsonResponse({
            id: "dom_1",
            name: "example.com",
            open_tracking: true,
            records: [
              { record: "SPF", name: "send", type: "TXT", value: "v=spf1" },
              { record: "DKIM", name: "resend._domainkey", type: "CNAME", value: "target.net" },
              {
                record: "Tracking",
                name: "resend._domainkey.example.com",
                type: "TXT",
                value: "tracking-value",
              },
            ],
          }),
        ),
    );

    const result = await fetchResendDomainRecords("example.com", { api_key: API_KEY });

    expect(result.records.map((record) => record.name)).toEqual([
      "send.example.com",
      "resend._domainkey.example.com",
      "resend._domainkey.example.com",
    ]);
  });

  it("ignores the MX records Resend reports", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(jsonResponse({ data: [{ id: "dom_1", name: "example.com" }] }))
        .mockResolvedValueOnce(
          jsonResponse({
            records: [
              {
                record: "MX",
                name: "send",
                type: "MX",
                value: "feedback-smtp.us-east-1.amazonses.com",
              },
            ],
          }),
        ),
    );

    const result = await fetchResendDomainRecords("example.com", { api_key: API_KEY });

    expect(result.records).toEqual([]);
    expect(result.instructions).toContain("did not report any TXT or CNAME records");
  });

  it("tells the operator to add the domain when it is not in the account yet", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ data: [] })));

    const result = await fetchResendDomainRecords("example.com", { api_key: API_KEY });

    expect(result.supported).toBe(true);
    expect(result.records).toEqual([]);
    expect(result.instructions).toContain("Add example.com in Resend");
  });

  it("throws when the API key is missing", async () => {
    await expect(fetchResendDomainRecords("example.com", {})).rejects.toThrow(
      "Resend API key not configured",
    );
  });

  it("throws when the Resend API answers with an error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, false, 401)));

    await expect(fetchResendDomainRecords("example.com", { api_key: API_KEY })).rejects.toThrow(
      "Resend returned 401",
    );
  });
});

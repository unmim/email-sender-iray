import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchSendGridDomainRecords } from "@/lib/domain-verification/provider-records/sendgrid";
import { fakeSendGridApiKey } from "../../../../helpers/fake-keys";

const API_KEY = fakeSendGridApiKey("domain");

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe("fetchSendGridDomainRecords", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the CNAME records SendGrid expects", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse([
        {
          id: 123,
          domain: "example.com",
          subdomain: "mail",
          dns: {
            mail_cname: {
              valid: true,
              type: "CNAME",
              host: "mail.example.com",
              data: "target1.net",
            },
            dkim1: {
              valid: true,
              type: "CNAME",
              host: "s1._domainkey.example.com",
              data: "target2.net",
            },
            dkim2: {
              valid: true,
              type: "CNAME",
              host: "s2._domainkey.example.com",
              data: "target3.net",
            },
          },
        },
      ]),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchSendGridDomainRecords("mail.example.com", { api_key: API_KEY });

    expect(result.supported).toBe(true);
    expect(result.records).toEqual([
      { type: "CNAME", name: "mail.example.com", value: "target1.net" },
      { type: "CNAME", name: "s1._domainkey.example.com", value: "target2.net" },
      { type: "CNAME", name: "s2._domainkey.example.com", value: "target3.net" },
    ]);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.sendgrid.com/v3/whitelabel/domains");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${API_KEY}`);
  });

  it("returns the SPF record SendGrid expects", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse([
          {
            id: 123,
            domain: "example.com",
            dns: {
              spf: {
                valid: true,
                type: "TXT",
                host: "example.com",
                data: "v=spf1 include:u7.wl.sendgrid.net -all",
              },
              dkim1: {
                valid: true,
                type: "CNAME",
                host: "s1._domainkey.example.com",
                data: "s1._domainkey.u7.wl.sendgrid.net",
              },
            },
          },
        ]),
      ),
    );

    const result = await fetchSendGridDomainRecords("example.com", { api_key: API_KEY });

    expect(result.records).toEqual([
      { type: "TXT", name: "example.com", value: "v=spf1 include:u7.wl.sendgrid.net -all" },
      {
        type: "CNAME",
        name: "s1._domainkey.example.com",
        value: "s1._domainkey.u7.wl.sendgrid.net",
      },
    ]);
  });

  it("reports the MX record ESIray cannot check", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse([
          {
            id: 123,
            domain: "example.com",
            dns: {
              mail_server: {
                valid: false,
                type: "MX",
                host: "mail.example.com",
                data: "sendgrid.net",
              },
              subdomain_spf: {
                valid: false,
                type: "TXT",
                host: "mail.example.com",
                data: "v=spf1 ip4:192.168.1.1 -all",
              },
            },
          },
        ]),
      ),
    );

    const result = await fetchSendGridDomainRecords("example.com", { api_key: API_KEY });

    expect(result.records).toEqual([
      { type: "TXT", name: "mail.example.com", value: "v=spf1 ip4:192.168.1.1 -all" },
    ]);
    expect(result.instructions).toContain("MX record");
    expect(result.instructions).toContain("sendgrid.net");
  });

  it("matches a domain that was authenticated without a subdomain", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse([
          {
            domain: "example.com",
            dns: {
              dkim1: { type: "TXT", host: "s1._domainkey.example.com", data: "v=DKIM1" },
            },
          },
        ]),
      ),
    );

    const result = await fetchSendGridDomainRecords("example.com", { api_key: API_KEY });

    expect(result.records).toEqual([
      { type: "TXT", name: "s1._domainkey.example.com", value: "v=DKIM1" },
    ]);
  });

  it("ignores a domain that belongs to another sending domain", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse([
          {
            domain: "other.com",
            subdomain: "mail",
            dns: {
              dkim1: { type: "CNAME", host: "s1._domainkey.other.com", data: "target.net" },
            },
          },
        ]),
      ),
    );

    const result = await fetchSendGridDomainRecords("mail.example.com", { api_key: API_KEY });

    expect(result.records).toEqual([]);
    expect(result.instructions).toContain("Authenticate mail.example.com in SendGrid");
  });

  it("throws when the API key is missing", async () => {
    await expect(fetchSendGridDomainRecords("example.com", {})).rejects.toThrow(
      "SendGrid API key not configured",
    );
  });

  it("throws when the SendGrid API answers with an error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, false, 403)));

    await expect(fetchSendGridDomainRecords("example.com", { api_key: API_KEY })).rejects.toThrow(
      "SendGrid returned 403",
    );
  });
});

import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchSesDomainRecords } from "@/lib/domain-verification/provider-records/amazon-ses";
import { fakeAwsAccessKeyId, fakeAwsSecretAccessKey } from "../../../../helpers/fake-keys";

const ACCESS_KEY = fakeAwsAccessKeyId("ses");
const SECRET_KEY = fakeAwsSecretAccessKey("ses");

const CREDENTIALS = {
  access_key: ACCESS_KEY,
  secret_key: SECRET_KEY,
  region: "eu-west-1",
};

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe("fetchSesDomainRecords", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the Easy DKIM CNAMEs and the MAIL FROM SPF record", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        DkimAttributes: {
          Tokens: ["token1", "token2", "token3"],
          SigningHostedZone: "Z123456789ABCDEFGHIJK",
          SigningEnabled: true,
        },
        MailFromAttributes: {
          MailFromDomain: "mail.example.com",
          MailFromDomainStatus: "Pending",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await fetchSesDomainRecords("example.com", CREDENTIALS);

    expect(result.supported).toBe(true);
    expect(result.records).toEqual([
      {
        type: "CNAME",
        name: "token1._domainkey.example.com",
        value: "token1.Z123456789ABCDEFGHIJK",
      },
      {
        type: "CNAME",
        name: "token2._domainkey.example.com",
        value: "token2.Z123456789ABCDEFGHIJK",
      },
      {
        type: "CNAME",
        name: "token3._domainkey.example.com",
        value: "token3.Z123456789ABCDEFGHIJK",
      },
      {
        type: "TXT",
        name: "mail.example.com",
        value: "v=spf1 include:amazonses.com ~all",
      },
    ]);

    expect(result.instructions).toContain("amazonses.mail.example.com");
    expect(result.instructions).toContain("10 feedback-smtp.eu-west-1.amazonses.com");
    expect(result.instructions).toContain("Pending");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://email.eu-west-1.amazonaws.com/v2/email/identities/example.com");
    expect(init.method).toBe("GET");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization?.startsWith(`AWS4-HMAC-SHA256 Credential=${ACCESS_KEY}/`)).toBe(
      true,
    );
    expect(headers["X-Amz-Content-Sha256"]).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });

  it("omits the MAIL FROM record when no custom MAIL FROM domain is configured", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          DkimAttributes: {
            Tokens: ["token1"],
            SigningHostedZone: "Z123456789ABCDEFGHIJK",
          },
        }),
      ),
    );

    const result = await fetchSesDomainRecords("example.com", CREDENTIALS);

    expect(result.records).toHaveLength(1);
    expect(result.records[0]?.type).toBe("CNAME");
  });

  it("tells the operator to create the identity when SES does not know it", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, false, 404)));

    const result = await fetchSesDomainRecords("example.com", CREDENTIALS);

    expect(result.supported).toBe(true);
    expect(result.records).toEqual([]);
    expect(result.instructions).toContain("Create example.com as a domain identity in Amazon SES");
  });

  it("throws when the credentials are incomplete", async () => {
    await expect(
      fetchSesDomainRecords("example.com", { access_key: "AKIA", secret_key: "secret" }),
    ).rejects.toThrow("Amazon SES access key, secret key and region are required");
  });

  it("throws when the SES API answers with an error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, false, 403)));

    await expect(fetchSesDomainRecords("example.com", CREDENTIALS)).rejects.toThrow(
      "Amazon SES returned 403",
    );
  });
});

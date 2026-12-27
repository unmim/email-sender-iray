import { describe, it, expect, vi, afterEach } from "vitest";
import { queryDnsRecords } from "@/lib/dns/doh";

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe("queryDnsRecords", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the TXT records of a name", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        Status: 0,
        Answer: [
          { type: 16, data: '"v=spf1 include:amazonses.com ~all"' },
          { type: 5, data: "redirect.example.net" },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await queryDnsRecords("example.com", "TXT");

    expect(result).toEqual({
      ok: true,
      status: 0,
      records: ['"v=spf1 include:amazonses.com ~all"'],
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("name=example.com");
    expect(url).toContain("type=TXT");
    expect((init.headers as Record<string, string>).accept).toBe("application/dns-json");
  });

  it("keeps only the records of the requested type", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          Status: 0,
          Answer: [
            { type: 5, data: "target.example.net" },
            { type: 1, data: "203.0.113.10" },
            { type: 28, data: "2001:db8::10" },
          ],
        }),
      ),
    );

    const result = await queryDnsRecords("alias.example.com", "CNAME");

    expect(result).toEqual({ ok: true, status: 0, records: ["target.example.net"] });
  });

  it("reports an unknown name with the raw DNS status and no records", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ Status: 3 })));

    const result = await queryDnsRecords("missing.example.com", "TXT");

    expect(result).toEqual({ ok: true, status: 3, records: [] });
  });

  it("reports the resolver as unavailable when the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));

    const result = await queryDnsRecords("example.com", "A");

    expect(result).toEqual({ ok: false, reason: "unavailable" });
  });

  it("reports the resolver as unavailable when the response is not ok", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({}, false, 503)));

    const result = await queryDnsRecords("example.com", "A");

    expect(result).toEqual({ ok: false, reason: "unavailable" });
  });

  it("reports the resolver as unavailable when the body is not JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.reject(new Error("not json")),
      } as unknown as Response),
    );

    const result = await queryDnsRecords("example.com", "A");

    expect(result).toEqual({ ok: false, reason: "unavailable" });
  });

  it("treats a missing status as a resolver failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse({ Answer: [] })));

    const result = await queryDnsRecords("example.com", "A");

    expect(result).toEqual({ ok: true, status: 1, records: [] });
  });
});

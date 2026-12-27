import { describe, it, expect, vi, beforeEach } from "vitest";
import { mapResendLastEvent, probeResendEmailStatus } from "@/lib/reconciliation/resend-probe";
import { fakeResendApiKey } from "../../../helpers/fake-keys";

const API_KEY = fakeResendApiKey("probe");

describe("mapResendLastEvent", () => {
  it("maps delivery-implying events to delivered", () => {
    expect(mapResendLastEvent("delivered")).toBe("delivered");
    expect(mapResendLastEvent("opened")).toBe("delivered");
    expect(mapResendLastEvent("clicked")).toBe("delivered");
  });

  it("maps definitive negative events faithfully", () => {
    expect(mapResendLastEvent("bounced")).toBe("bounced");
    expect(mapResendLastEvent("complained")).toBe("complained");
  });

  it("stays unresolved for early, unknown and missing events", () => {
    expect(mapResendLastEvent("email_sent")).toBe("unresolved");
    expect(mapResendLastEvent("scheduled")).toBe("unresolved");
    expect(mapResendLastEvent("totally_not_documented")).toBe("unresolved");
    expect(mapResendLastEvent(null)).toBe("unresolved");
    expect(mapResendLastEvent(undefined)).toBe("unresolved");
    expect(mapResendLastEvent(42)).toBe("unresolved");
  });
});

describe("probeResendEmailStatus", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns the mapped outcome for a successful lookup", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ last_event: "delivered" }),
    });
    vi.stubGlobal("fetch", fetchMock);

    const probe = await probeResendEmailStatus("re_id_1", API_KEY);

    expect(probe).toEqual({ outcome: "delivered", lastEvent: "delivered" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails/re_id_1");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${API_KEY}`);
  });

  it("reports null instead of an outcome when the API rejects", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
    });
    vi.stubGlobal("fetch", fetchMock);

    const probe = await probeResendEmailStatus("re_missing", API_KEY);

    expect(probe).toBeNull();
  });

  it("reports null instead of an outcome when the request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));

    const probe = await probeResendEmailStatus("re_id_1", API_KEY);

    expect(probe).toBeNull();
  });
});

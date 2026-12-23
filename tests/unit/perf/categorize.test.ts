import { describe, expect, it } from "vitest";
import {
  categorizeRequest,
  isAssetPath,
  isWorkerCategory,
  normalizeUrl,
  requestKey,
} from "../../../performance/lib/categorize.ts";

const BASE = "http://localhost:3311";

describe("normalizeUrl", () => {
  it("parses an http URL and sorts query names", () => {
    const normalized = normalizeUrl(`${BASE}/pricing?_rsc=abc&foo=1&bar=2`, BASE);
    expect(normalized).not.toBeNull();
    expect(normalized?.path).toBe("/pricing");
    expect(normalized?.queryNames).toEqual(["_rsc", "bar", "foo"]);
    expect(normalized?.origin).toBe(BASE);
  });

  it("rejects non-http(s) protocols", () => {
    expect(normalizeUrl("data:text/plain,hello", BASE)).toBeNull();
    expect(normalizeUrl("about:blank", BASE)).toBeNull();
  });

  it("rejects malformed URLs", () => {
    expect(normalizeUrl("not a url", BASE)).toBeNull();
  });

  it("embeds the origin in the path for external URLs", () => {
    const normalized = normalizeUrl("https://cdn.example.com/lib.js", BASE);
    expect(normalized?.path).toBe("https://cdn.example.com/lib.js");
    expect(normalized?.origin).toBe("https://cdn.example.com");
  });
});

describe("isAssetPath", () => {
  it("recognizes static assets", () => {
    expect(isAssetPath("/_next/static/chunks/index-abc.js")).toBe(true);
    expect(isAssetPath("/_next/static/_vinext_fonts/poppins.woff2")).toBe(true);
    expect(isAssetPath("/favicon.ico")).toBe(true);
    expect(isAssetPath("/openapi.yaml")).toBe(true);
    expect(isAssetPath("/images/logo.svg")).toBe(true);
  });

  it("does not classify app routes as assets", () => {
    expect(isAssetPath("/pricing")).toBe(false);
    expect(isAssetPath("/dashboard/usage")).toBe(false);
    expect(isAssetPath("/api/auth/get-session")).toBe(false);
  });
});

describe("categorizeRequest", () => {
  const base = { origin: BASE, path: "/", queryNames: [] as string[] };
  it("marks other origins as external", () => {
    expect(
      categorizeRequest(
        { ...base, origin: "https://cdn.example.com", path: "https://cdn.example.com/lib.js" },
        BASE,
        "GET",
        "script",
      ),
    ).toBe("external");
  });

  it("classifies static assets", () => {
    expect(
      categorizeRequest({ ...base, path: "/_next/static/app.css" }, BASE, "GET", "stylesheet"),
    ).toBe("asset");
  });

  it("classifies better-auth endpoints before generic api", () => {
    expect(
      categorizeRequest({ ...base, path: "/api/auth/get-session" }, BASE, "GET", "fetch"),
    ).toBe("auth-api");
    expect(categorizeRequest({ ...base, path: "/api/auth/sign-in" }, BASE, "POST", "fetch")).toBe(
      "auth-api",
    );
  });

  it("classifies api routes even on POST", () => {
    expect(categorizeRequest({ ...base, path: "/api/v1/send" }, BASE, "POST", "fetch")).toBe("api");
  });

  it("classifies same-origin non-api POSTs as server actions", () => {
    expect(categorizeRequest({ ...base, path: "/dashboard/usage" }, BASE, "POST", "fetch")).toBe(
      "action",
    );
  });

  it("classifies documents", () => {
    expect(categorizeRequest({ ...base, path: "/" }, BASE, "GET", "document")).toBe("document");
  });

  it("classifies RSC navigations and prefetches by the _rsc query param", () => {
    expect(
      categorizeRequest({ ...base, path: "/pricing", queryNames: ["_rsc"] }, BASE, "GET", "fetch"),
    ).toBe("rsc");
  });

  it("falls back to fetch for other same-origin requests", () => {
    expect(categorizeRequest({ ...base, path: "/invite/abc123" }, BASE, "GET", "other")).toBe(
      "fetch",
    );
  });
});

describe("requestKey", () => {
  const base = { origin: BASE, path: "/", queryNames: [] as string[] };

  it("combines method, path and sorted query names without values", () => {
    expect(requestKey("GET", { ...base, path: "/pricing", queryNames: ["_rsc"] })).toBe(
      "GET /pricing?_rsc",
    );
    expect(requestKey("POST", { ...base, path: "/api/auth/sign-in", queryNames: [] })).toBe(
      "POST /api/auth/sign-in",
    );
  });
});

describe("isWorkerCategory", () => {
  it("accepts worker-invoking categories and rejects asset/external", () => {
    expect(isWorkerCategory("document")).toBe(true);
    expect(isWorkerCategory("rsc")).toBe(true);
    expect(isWorkerCategory("action")).toBe(true);
    expect(isWorkerCategory("auth-api")).toBe(true);
    expect(isWorkerCategory("api")).toBe(true);
    expect(isWorkerCategory("fetch")).toBe(true);
    expect(isWorkerCategory("asset")).toBe(false);
    expect(isWorkerCategory("external")).toBe(false);
  });
});

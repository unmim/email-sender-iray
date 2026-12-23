import { describe, expect, it } from "vitest";
import {
  buildAppCsp,
  buildDocsCsp,
  buildSecurityHeaderRules,
  resolveSecurityEnvironment,
  STRICT_APP_CSP_PATH_SOURCE,
} from "@/lib/security-headers";

function headerValue(
  rule: { headers: Array<{ key: string; value: string }> },
  key: string,
): string | undefined {
  return rule.headers.find((header) => header.key === key)?.value;
}

describe("resolveSecurityEnvironment", () => {
  it("maps CLOUDFLARE_ENV to production, staging, or development", () => {
    expect(resolveSecurityEnvironment({ CLOUDFLARE_ENV: "production" })).toBe("production");
    expect(resolveSecurityEnvironment({ CLOUDFLARE_ENV: " PRODUCTION " })).toBe("production");
    expect(resolveSecurityEnvironment({ CLOUDFLARE_ENV: "staging" })).toBe("staging");
    expect(resolveSecurityEnvironment({ CLOUDFLARE_ENV: "development" })).toBe("development");
    expect(resolveSecurityEnvironment({})).toBe("development");
    expect(resolveSecurityEnvironment({ CLOUDFLARE_ENV: "unexpected" })).toBe("development");
  });
});

describe("CSP builders", () => {
  it("keeps the app CSP strict in production and staging", () => {
    for (const environment of ["production", "staging"] as const) {
      const csp = buildAppCsp(environment);
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self' 'unsafe-inline'");
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).not.toContain("cdn.jsdelivr.net");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).toContain("upgrade-insecure-requests");
      expect(csp).toContain("img-src 'self' data: blob: https:");
    }
  });

  it("adds dev-server allowances only in development", () => {
    const csp = buildAppCsp("development");
    expect(csp).toContain("'unsafe-eval'");
    expect(csp).toContain("ws:");
    expect(csp).toContain("http://localhost:*");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("allows only the Scalar CDN for /docs in addition to the app baseline", () => {
    const docs = buildDocsCsp("production");
    expect(docs).toContain("https://cdn.jsdelivr.net");
    expect(docs).toContain("frame-ancestors 'none'");

    const app = buildAppCsp("production");
    expect(app).not.toContain("https://cdn.jsdelivr.net");
    expect(app).not.toBe(docs);

    const docsDev = buildDocsCsp("development");
    expect(docsDev).toContain("https://cdn.jsdelivr.net");
    expect(docsDev).toContain("'unsafe-eval'");
  });
});

describe("buildSecurityHeaderRules", () => {
  const baselineKeys = [
    "X-Content-Type-Options",
    "X-Frame-Options",
    "Referrer-Policy",
    "Permissions-Policy",
    "Cross-Origin-Opener-Policy",
  ];

  it("applies baseline headers to the app and docs without HSTS outside production", () => {
    const rules = buildSecurityHeaderRules("staging");
    expect(rules).toHaveLength(2);
    const app = rules[0];
    const docs = rules[1];
    if (!app || !docs) throw new Error("expected app and docs header rules");
    expect(app.source).toBe(STRICT_APP_CSP_PATH_SOURCE);
    expect(docs.source).toBe("/docs");

    for (const rule of rules) {
      for (const key of baselineKeys) {
        expect(headerValue(rule, key), key).toBeTruthy();
      }
      expect(headerValue(rule, "Strict-Transport-Security")).toBeUndefined();
    }

    expect(headerValue(app, "X-Content-Type-Options")).toBe("nosniff");
    expect(headerValue(app, "X-Frame-Options")).toBe("DENY");
    expect(headerValue(app, "Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(headerValue(app, "Cross-Origin-Opener-Policy")).toBe("same-origin-allow-popups");
    expect(headerValue(app, "Content-Security-Policy")).toBe(buildAppCsp("staging"));
    expect(headerValue(docs, "Content-Security-Policy")).toBe(buildDocsCsp("staging"));
  });

  it("adds HSTS only in production", () => {
    const productionRules = buildSecurityHeaderRules("production");
    for (const rule of productionRules) {
      expect(headerValue(rule, "Strict-Transport-Security")).toBe(
        "max-age=31536000; includeSubDomains",
      );
    }

    const devRules = buildSecurityHeaderRules("development");
    for (const rule of devRules) {
      expect(headerValue(rule, "Strict-Transport-Security")).toBeUndefined();
    }
  });

  it("returns independent rule and header objects", () => {
    const first = buildSecurityHeaderRules("production");
    first[0]?.headers.push({ key: "X-Test", value: "1" });
    const second = buildSecurityHeaderRules("production");
    const appRule = second[0];
    if (!appRule) throw new Error("expected an app header rule");
    expect(headerValue(appRule, "X-Test")).toBeUndefined();
  });
});

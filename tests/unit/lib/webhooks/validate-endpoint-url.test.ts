import { describe, it, expect, vi } from "vitest";
import {
  resolvePublicAddresses,
  validateEndpointUrl,
  validateEndpointUrlWithDns,
} from "@/lib/webhooks/validate-endpoint-url";

describe("validateEndpointUrl", () => {
  it("accepts a public https endpoint", () => {
    expect(validateEndpointUrl("https://hooks.example.com/esiray")).toEqual({
      ok: true,
    });
  });

  it("accepts http for localhost only when development mode is allowed", () => {
    expect(validateEndpointUrl("http://localhost:3000/webhook").ok).toBe(false);
    expect(validateEndpointUrl("http://127.0.0.1:8787/webhook").ok).toBe(false);
    expect(validateEndpointUrl("http://[::1]:3000/webhook").ok).toBe(false);
    expect(validateEndpointUrl("http://localhost:3000/webhook", { allowLocalhost: true })).toEqual({
      ok: true,
    });
    expect(validateEndpointUrl("http://127.0.0.1:8787/webhook", { allowLocalhost: true })).toEqual({
      ok: true,
    });
    expect(validateEndpointUrl("http://[::1]:3000/webhook", { allowLocalhost: true })).toEqual({
      ok: true,
    });
  });

  it("does not allow http for a non-local host even in development mode", () => {
    expect(validateEndpointUrl("http://hooks.example.com/hook", { allowLocalhost: true }).ok).toBe(
      false,
    );
  });

  it("rejects invalid URLs", () => {
    const result = validateEndpointUrl("not-a-url");
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("must be a valid URL");
  });

  it("rejects http for non-local hosts", () => {
    const result = validateEndpointUrl("http://hooks.example.com/hook");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("https://");
  });

  it("rejects non-http(s) schemes", () => {
    for (const target of ["ftp://hooks.example.com/hook", "file:///etc/passwd"]) {
      const result = validateEndpointUrl(target);
      expect(result.ok).toBe(false);
      expect(result.reason).toContain("https://");
    }
  });

  it("rejects private and link-local IPv4 literals over https", () => {
    const targets = [
      "https://127.0.0.1/hook",
      "https://10.0.0.5/hook",
      "https://172.16.0.1/hook",
      "https://172.31.255.255/hook",
      "https://192.168.0.1/hook",
      "https://169.254.0.1/latest/meta-data",
      "https://0.0.0.0/hook",
      "https://0.1.2.3/hook",
      "https://100.64.0.1/hook",
      "https://100.127.255.254/hook",
    ];
    for (const target of targets) {
      const result = validateEndpointUrl(target);
      expect(result.ok, target).toBe(false);
      expect(result.reason, target).toBe("must not target a private or internal network address");
    }
  });

  it("rejects private IPv6 literals over https", () => {
    expect(validateEndpointUrl("https://[::1]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[::]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[fc00::1]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[fd00::1]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[fe80::1]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[fe90::1]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[fea0::1]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[feb0::1]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[::ffff:127.0.0.1]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[::ffff:7f00:1]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[::ffff:a00:5]/hook").ok).toBe(false);
    expect(validateEndpointUrl("https://[::ffff:ac10:1]/hook").ok).toBe(false);
  });

  it("accepts a public IPv4 literal", () => {
    expect(validateEndpointUrl("https://203.0.113.10/hook").ok).toBe(true);
  });

  it("rejects out-of-range IPv4 octets and malformed numeric hosts", () => {
    for (const target of [
      "https://256.0.0.1/hook",
      "https://1.1.1.256/hook",
      "https://999.999.999.999/hook",
      "https://x10.0.0.1/hook",
    ]) {
      const result = validateEndpointUrl(target);
      expect(result.ok, target).toBe(false);
      expect(result.reason, target).toBe("must be a valid URL");
    }
  });

  it("rejects encoded IPv4 forms that normalize to private addresses", () => {
    for (const target of [
      "https://0177.0.0.1/hook",
      "https://2130706433/hook",
      "https://0x7f000001/hook",
      "https://127.1/hook",
      "https://0x0a000001/hook",
    ]) {
      const result = validateEndpointUrl(target);
      expect(result.ok, target).toBe(false);
      expect(result.reason, target).toBe("must not target a private or internal network address");
    }
  });

  it("rejects additional private addresses mapped into IPv6", () => {
    for (const target of [
      "https://[::ffff:a9fe:a9fe]/hook",
      "https://[::ffff:c0a8:1]/hook",
      "https://[::ffff:6440:1]/hook",
      "https://[::ffff:0:0]/hook",
    ]) {
      const result = validateEndpointUrl(target);
      expect(result.ok, target).toBe(false);
      expect(result.reason, target).toBe("must not target a private or internal network address");
    }
  });

  it("accepts public addresses mapped into IPv6 including dotted form", () => {
    for (const target of ["https://[::ffff:8.8.8.8]/hook", "https://[::ffff:643f:ffff]/hook"]) {
      expect(validateEndpointUrl(target).ok, target).toBe(true);
    }
  });

  it("accepts public addresses just outside private IPv4 ranges", () => {
    const targets = [
      "https://11.0.0.1/hook",
      "https://100.63.255.255/hook",
      "https://100.128.0.1/hook",
      "https://169.253.0.1/hook",
      "https://172.15.255.255/hook",
      "https://172.32.0.1/hook",
      "https://192.169.0.1/hook",
      "https://1.254.0.1/hook",
      "https://173.16.0.1/hook",
      "https://173.31.0.1/hook",
      "https://193.168.0.1/hook",
      "https://101.64.0.1/hook",
      "https://101.127.0.1/hook",
    ];
    for (const target of targets) {
      expect(validateEndpointUrl(target).ok, target).toBe(true);
    }
  });

  it("does not treat a public hostname beginning with a private IPv4-looking label as private", () => {
    expect(validateEndpointUrl("https://10.0.0.5.example.com/hook").ok).toBe(true);
  });

  it("accepts a public IPv6 literal", () => {
    expect(validateEndpointUrl("https://[2606:2800:220:1::1]/hook").ok).toBe(true);
    expect(validateEndpointUrl("https://[::ffff:cb00:710a]/hook").ok).toBe(true);
    expect(validateEndpointUrl("https://[::ffff:cb01:710a]/hook").ok).toBe(true);
    expect(validateEndpointUrl("https://[::ffff:ac0f:1]/hook").ok).toBe(true);
  });
});

describe("validateEndpointUrlWithDns", () => {
  it("accepts a hostname that resolves only to public addresses", async () => {
    const resolveHost = vi.fn().mockResolvedValue(["203.0.113.10", "2606:2800:220:1::1"]);

    const result = await validateEndpointUrlWithDns("https://hooks.example.com/hook", {
      resolveHost,
    });

    expect(result).toEqual({ ok: true });
    expect(resolveHost).toHaveBeenCalledWith("hooks.example.com");
  });

  it("rejects a hostname when any A or AAAA record is private", async () => {
    const resolveHost = vi.fn().mockResolvedValue(["203.0.113.10", "10.0.0.5"]);

    await expect(
      validateEndpointUrlWithDns("https://hooks.example.com/hook", { resolveHost }),
    ).resolves.toEqual({
      ok: false,
      reason: "must not target a private or internal network address",
    });

    resolveHost.mockResolvedValue(["2606:2800:220:1::1", "fd00::1"]);
    await expect(
      validateEndpointUrlWithDns("https://hooks.example.com/hook", { resolveHost }),
    ).resolves.toEqual({
      ok: false,
      reason: "must not target a private or internal network address",
    });
  });

  it("rejects a hostname that resolves to no address", async () => {
    const resolveHost = vi.fn().mockResolvedValue([]);

    await expect(
      validateEndpointUrlWithDns("https://hooks.example.com/hook", { resolveHost }),
    ).resolves.toEqual({ ok: false, reason: "did not resolve to a public address" });
  });

  it("reports a DNS lookup failure as transient", async () => {
    const resolveHost = vi.fn().mockResolvedValue(null);

    await expect(
      validateEndpointUrlWithDns("https://hooks.example.com/hook", { resolveHost }),
    ).resolves.toEqual({ ok: false, reason: "could not be resolved", transient: true });
  });

  it("does not resolve literal addresses that are already validated", async () => {
    const resolveHost = vi.fn();

    await expect(
      validateEndpointUrlWithDns("https://203.0.113.10/hook", { resolveHost }),
    ).resolves.toEqual({ ok: true });
    await expect(
      validateEndpointUrlWithDns("https://[2606:2800:220:1::1]/hook", { resolveHost }),
    ).resolves.toEqual({ ok: true });
    expect(resolveHost).not.toHaveBeenCalled();
  });

  it("does not resolve localhost when development mode allows it", async () => {
    const resolveHost = vi.fn();

    await expect(
      validateEndpointUrlWithDns("http://localhost:3000/hook", {
        allowLocalhost: true,
        resolveHost,
      }),
    ).resolves.toEqual({ ok: true });
    expect(resolveHost).not.toHaveBeenCalled();
  });

  it("rejects an invalid literal URL before any DNS lookup", async () => {
    const resolveHost = vi.fn();

    await expect(
      validateEndpointUrlWithDns("http://hooks.example.com/hook", { resolveHost }),
    ).resolves.toEqual({
      ok: false,
      reason: "must use https:// (http:// is allowed only for localhost during development)",
    });
    expect(resolveHost).not.toHaveBeenCalled();
  });
});

describe("resolvePublicAddresses", () => {
  it("queries A and AAAA records over DNS-over-HTTPS", async () => {
    const fetchMock = vi.fn(async (input: unknown) => {
      const type = new URL(String(input)).searchParams.get("type");
      return Response.json({
        Status: 0,
        Answer:
          type === "AAAA"
            ? [{ type: 28, data: "2606:2800:220:1::1" }]
            : [{ type: 1, data: "203.0.113.10" }],
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    await expect(resolvePublicAddresses("hooks.example.com")).resolves.toEqual([
      "203.0.113.10",
      "2606:2800:220:1::1",
    ]);
    vi.unstubAllGlobals();
  });

  it("returns null when the resolver is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(null, { status: 503 })),
    );

    await expect(resolvePublicAddresses("hooks.example.com")).resolves.toBeNull();
    vi.unstubAllGlobals();
  });

  it("returns no addresses for a non-zero DNS status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ Status: 3 })),
    );

    await expect(resolvePublicAddresses("missing.example.com")).resolves.toEqual([]);
    vi.unstubAllGlobals();
  });

  it("treats a SERVFAIL response as a transient resolver failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ Status: 2 })),
    );

    await expect(resolvePublicAddresses("flaky.example.com")).resolves.toBeNull();
    vi.unstubAllGlobals();
  });

  it("reports a transient failure if either the A or AAAA lookup fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        const type = new URL(String(input)).searchParams.get("type");
        if (type === "AAAA") {
          return Response.json({ Status: 2 });
        }
        return Response.json({ Status: 0, Answer: [{ type: 1, data: "203.0.113.10" }] });
      }),
    );

    await expect(resolvePublicAddresses("flaky.example.com")).resolves.toBeNull();
    vi.unstubAllGlobals();
  });

  it("reports a transient failure when the A lookup fails and AAAA succeeds", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: unknown) => {
        const type = new URL(String(input)).searchParams.get("type");
        if (type === "A") {
          return Response.json({ Status: 2 });
        }
        return Response.json({
          Status: 0,
          Answer: [{ type: 28, data: "2606:2800:220:1::1" }],
        });
      }),
    );

    await expect(resolvePublicAddresses("flaky.example.com")).resolves.toBeNull();
    vi.unstubAllGlobals();
  });
});

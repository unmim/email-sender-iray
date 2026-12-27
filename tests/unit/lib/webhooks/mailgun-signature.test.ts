import { describe, it, expect } from "vitest";
import { verifyMailgunSignature } from "@/lib/webhooks/mailgun-signature";

const SIGNING_KEY = "0123456789abcdef0123456789abcdef";
const NOW = 1_770_000_000_000;

async function hmacHex(key: string, payload: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(mac))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function signedPayload(overrides: Partial<{ token: string; timestamp: string }> = {}) {
  const token = overrides.token ?? "e0b5477167110d68991efc6b9f89f0a11066af27834600e123";
  const timestamp = overrides.timestamp ?? String(Math.floor(NOW / 1000));
  const signature = await hmacHex(SIGNING_KEY, `${timestamp}${token}`);
  return { token, timestamp, signature };
}

describe("verifyMailgunSignature", () => {
  it("accepts a signature next to the event fields", async () => {
    const signature = await signedPayload();

    const valid = await verifyMailgunSignature({ event: "delivered", signature }, SIGNING_KEY, {
      now: NOW,
    });

    expect(valid).toBe(true);
  });

  it("accepts a signature inside the legacy event-data envelope", async () => {
    const signature = await signedPayload();

    const valid = await verifyMailgunSignature(
      { "event-data": { event: "opened" }, signature },
      SIGNING_KEY,
      { now: NOW },
    );

    expect(valid).toBe(true);
  });

  it("rejects a signature made with another key", async () => {
    const signature = await signedPayload();
    const tampered = { ...signature, signature: signature.signature.replace(/^./, "0") };

    const valid = await verifyMailgunSignature(
      { event: "delivered", signature: tampered },
      SIGNING_KEY,
      { now: NOW },
    );

    expect(valid).toBe(false);
  });

  it("rejects a payload without a signature object", async () => {
    const valid = await verifyMailgunSignature({ event: "delivered" }, SIGNING_KEY, { now: NOW });

    expect(valid).toBe(false);
  });

  it("rejects a stale signature timestamp", async () => {
    const signature = await signedPayload({ timestamp: String(Math.floor(NOW / 1000) - 100_000) });

    const valid = await verifyMailgunSignature({ event: "delivered", signature }, SIGNING_KEY, {
      now: NOW,
    });

    expect(valid).toBe(false);
  });

  it("rejects a signature that is not hexadecimal", async () => {
    const signature = await signedPayload();

    const valid = await verifyMailgunSignature(
      { event: "delivered", signature: { ...signature, signature: "zzzz" } },
      SIGNING_KEY,
      { now: NOW },
    );

    expect(valid).toBe(false);
  });

  it("rejects an empty signing key", async () => {
    const signature = await signedPayload();

    const valid = await verifyMailgunSignature({ event: "delivered", signature }, "", { now: NOW });

    expect(valid).toBe(false);
  });
});

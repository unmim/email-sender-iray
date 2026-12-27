import { describe, it, expect } from "vitest";
import { verifyPaddleSignature } from "@/lib/paddle/signature";
import { fakeWebhookSecret } from "../../../helpers/fake-keys";

const SECRET = fakeWebhookSecret("paddle");
const BODY = JSON.stringify({
  event_id: "evt_001",
  event_type: "subscription.activated",
  occurred_at: "2026-09-01T12:00:00.000Z",
  data: { id: "sub_001" },
});
const NOW = 1756684800000;
const NOW_SECONDS = 1756684800;

async function hmacHex(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function sign(body: string, secret: string, timestampSeconds: number): Promise<string> {
  const hex = await hmacHex(`${timestampSeconds}:${body}`, secret);
  return `ts=${timestampSeconds};h1=${hex}`;
}

describe("verifyPaddleSignature", () => {
  it("accepts a valid signature with a seconds-based ts (live Paddle format)", async () => {
    const header = await sign(BODY, SECRET, NOW_SECONDS);
    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(true);
  });

  it("matches the exact ts/h1 shape from the Paddle docs example", async () => {
    const ts = 1671552777;
    const hex = await hmacHex(`${ts}:${BODY}`, SECRET);
    const header = `ts=${ts};h1=${hex}`;

    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: ts * 1000,
    });
    expect(result).toBe(true);
  });

  it("rejects a millisecond-based ts (would be outside tolerance)", async () => {
    const header = await sign(BODY, SECRET, NOW);
    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("accepts any h1 during secret rotation", async () => {
    const oldKey = await hmacHex(`${NOW_SECONDS}:${BODY}`, fakeWebhookSecret("rotating-out"));
    const currentKey = await hmacHex(`${NOW_SECONDS}:${BODY}`, SECRET);
    const header = `ts=${NOW_SECONDS};h1=${oldKey};h1=${currentKey}`;

    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(true);
  });

  it("rejects when none of the rotated h1 values match", async () => {
    const staleKey = await hmacHex(`${NOW_SECONDS}:${BODY}`, fakeWebhookSecret("wrong"));
    const otherStaleKey = await hmacHex(`${NOW_SECONDS}:${BODY}`, fakeWebhookSecret("also-wrong"));
    const header = `ts=${NOW_SECONDS};h1=${staleKey};h1=${otherStaleKey}`;

    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("tolerates whitespace around header keys and values", async () => {
    const hex = await hmacHex(`${NOW_SECONDS}:${BODY}`, SECRET);
    const header = `ts= ${NOW_SECONDS} ; h1=${hex}`;

    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(true);
  });

  it("accepts an uppercase h1 hex value", async () => {
    const header = (await sign(BODY, SECRET, NOW_SECONDS)).replace(
      /h1=([0-9a-f]+)/,
      (_match, hex: string) => `h1=${hex.toUpperCase()}`,
    );
    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(true);
  });

  it("rejects a signature from a different secret", async () => {
    const header = await sign(BODY, fakeWebhookSecret("other"), NOW_SECONDS);
    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a tampered body", async () => {
    const header = await sign(BODY, SECRET, NOW_SECONDS);
    const result = await verifyPaddleSignature(`${BODY} `, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a missing header", async () => {
    const result = await verifyPaddleSignature(BODY, null, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a malformed header without h1", async () => {
    const result = await verifyPaddleSignature(BODY, `ts=${NOW_SECONDS}`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a malformed header without ts", async () => {
    const hex = await hmacHex(`${NOW_SECONDS}:${BODY}`, SECRET);
    const result = await verifyPaddleSignature(BODY, `h1=${hex}`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a non-numeric timestamp", async () => {
    const hex = await hmacHex(`not-a-number:${BODY}`, SECRET);
    const result = await verifyPaddleSignature(BODY, `ts=not-a-number;h1=${hex}`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a header without ts even when the clock is at the epoch", async () => {
    const hex = await hmacHex(`null:${BODY}`, SECRET);
    const result = await verifyPaddleSignature(BODY, `h1=${hex}`, SECRET, {
      now: 0,
    });
    expect(result).toBe(false);
  });

  it("rejects a header with a non-numeric empty ts key even at the epoch", async () => {
    const hex = await hmacHex(`null:${BODY}`, SECRET);
    const result = await verifyPaddleSignature(BODY, `ts;h1=${hex}`, SECRET, {
      now: 0,
    });
    expect(result).toBe(false);
  });

  it("rejects a stale timestamp outside the tolerance", async () => {
    const stale = NOW_SECONDS - 10 * 60;
    const header = await sign(BODY, SECRET, stale);
    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a future timestamp outside the tolerance", async () => {
    const future = NOW_SECONDS + 10 * 60;
    const header = await sign(BODY, SECRET, future);
    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("accepts a timestamp within the tolerance", async () => {
    const recent = NOW_SECONDS - 4 * 60;
    const header = await sign(BODY, SECRET, recent);
    const result = await verifyPaddleSignature(BODY, header, SECRET, {
      now: NOW,
    });
    expect(result).toBe(true);
  });

  it("rejects an empty secret", async () => {
    const header = await sign(BODY, SECRET, NOW_SECONDS);
    const result = await verifyPaddleSignature(BODY, header, "", {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a truncated h1 value", async () => {
    const hex = await hmacHex(`${NOW_SECONDS}:${BODY}`, SECRET);
    const result = await verifyPaddleSignature(
      BODY,
      `ts=${NOW_SECONDS};h1=${hex.slice(0, 32)}`,
      SECRET,
      { now: NOW },
    );
    expect(result).toBe(false);
  });

  it("rejects an h1 value extended past the expected length", async () => {
    const hex = await hmacHex(`${NOW_SECONDS}:${BODY}`, SECRET);
    const result = await verifyPaddleSignature(BODY, `ts=${NOW_SECONDS};h1=${hex}00`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a matching hmac placed under a non-h1 key", async () => {
    const hex = await hmacHex(`${NOW_SECONDS}:${BODY}`, SECRET);
    const result = await verifyPaddleSignature(BODY, `ts=${NOW_SECONDS};x=${hex}`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("accepts a timestamp exactly at the tolerance boundary", async () => {
    const atBoundary = NOW_SECONDS - 300;
    const header = await sign(BODY, SECRET, atBoundary);
    const result = await verifyPaddleSignature(BODY, header, SECRET, { now: NOW });
    expect(result).toBe(true);
  });

  it("ignores malformed header parts before valid fields", async () => {
    const valid = await sign(BODY, SECRET, NOW_SECONDS);

    const result = await verifyPaddleSignature(BODY, `garbage;${valid}`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(true);
  });

  it("ignores malformed header parts after valid fields", async () => {
    const valid = await sign(BODY, SECRET, NOW_SECONDS);

    const result = await verifyPaddleSignature(BODY, `${valid};garbage`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(true);
  });

  it("ignores a malformed ts-like part after valid fields", async () => {
    const valid = await sign(BODY, SECRET, NOW_SECONDS);

    const result = await verifyPaddleSignature(BODY, `${valid};tsX`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(true);
  });

  it("rejects a header consisting only of malformed parts", async () => {
    const result = await verifyPaddleSignature(BODY, "garbage", SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects an empty ts value", async () => {
    const hex = await hmacHex(`:${BODY}`, SECRET);
    const result = await verifyPaddleSignature(BODY, `ts=;h1=${hex}`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects an empty h1 value", async () => {
    const result = await verifyPaddleSignature(BODY, `ts=${NOW_SECONDS};h1=`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });

  it("rejects a header with a non-numeric empty key", async () => {
    const result = await verifyPaddleSignature(BODY, `ts=${NOW_SECONDS};=value`, SECRET, {
      now: NOW,
    });
    expect(result).toBe(false);
  });
});

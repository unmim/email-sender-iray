import { describe, it, expect } from "vitest";
import { signStandardWebhooks, verifyStandardWebhooks } from "@/lib/webhooks/standard-webhooks";

const SECRET = `whsec_${btoa("resend-signature-test-secret")}`;
const RAW_SECRET = btoa("resend-signature-test-secret");
const ID = "msg_01hv8t3p9r2q4x7y9z";
const BODY = JSON.stringify({
  type: "email.delivered",
  created_at: "2026-09-18T10:30:00.000Z",
});
const NOW_MS = 1_700_000_000_000;
const NOW_TS = String(Math.floor(NOW_MS / 1000));

describe("signStandardWebhooks", () => {
  it("returns a v1-prefixed base64 signature that verifies", async () => {
    const signature = await signStandardWebhooks(ID, NOW_TS, BODY, SECRET);

    expect(signature.startsWith("v1,")).toBe(true);
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(true);
  });

  it("produces a signature that fails verification for a different secret", async () => {
    const signature = await signStandardWebhooks(
      ID,
      NOW_TS,
      BODY,
      `whsec_${btoa("attacker-secret")}`,
    );
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });
});

describe("verifyStandardWebhooks", () => {
  it("accepts a valid signature", async () => {
    const signature = await signStandardWebhooks(ID, NOW_TS, BODY, SECRET);
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(true);
  });

  it("accepts a secret without the whsec_ prefix", async () => {
    const signature = await signStandardWebhooks(ID, NOW_TS, BODY, SECRET);
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature },
      RAW_SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(true);
  });

  it("rejects a signature produced with a different secret", async () => {
    const signature = await signStandardWebhooks(
      ID,
      NOW_TS,
      BODY,
      `whsec_${btoa("attacker-secret")}`,
    );
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });

  it("rejects when the raw body was altered after signing", async () => {
    const signature = await signStandardWebhooks(ID, NOW_TS, BODY, SECRET);
    const result = await verifyStandardWebhooks(
      `${BODY} `,
      { id: ID, timestamp: NOW_TS, signature },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });

  it("rejects missing svix headers", async () => {
    const result = await verifyStandardWebhooks(
      BODY,
      { id: null, timestamp: NOW_TS, signature: "v1,abc" },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });

  it("rejects a missing secret", async () => {
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature: "v1,abc" },
      "",
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });

  it("rejects a non-numeric timestamp", async () => {
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: "not-a-number", signature: "v1,abc" },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });

  it("rejects a stale timestamp outside the tolerance window", async () => {
    const staleTs = String(Number(NOW_TS) - 301);
    const signature = await signStandardWebhooks(ID, staleTs, BODY, SECRET);
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: staleTs, signature },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });

  it("rejects a timestamp too far in the future", async () => {
    const futureTs = String(Number(NOW_TS) + 301);
    const signature = await signStandardWebhooks(ID, futureTs, BODY, SECRET);
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: futureTs, signature },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });

  it("accepts when any space-separated v1 signature matches", async () => {
    const good = await signStandardWebhooks(ID, NOW_TS, BODY, SECRET);
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature: `v1,d3Jvbg== ${good}` },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(true);
  });

  it("rejects when no v1 signature is present", async () => {
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature: "v2,whatever" },
      SECRET,
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });

  it("rejects an empty whsec_ secret", async () => {
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature: "v1,abc" },
      "whsec_",
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });

  it("rejects a secret that is not valid base64", async () => {
    const result = await verifyStandardWebhooks(
      BODY,
      { id: ID, timestamp: NOW_TS, signature: "v1,abc" },
      "whsec_!!!not-base64!!!",
      { now: NOW_MS },
    );
    expect(result).toBe(false);
  });
});

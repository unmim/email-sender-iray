import { describe, it, expect } from "vitest";
import { verifySendGridSignature } from "@/lib/webhooks/sendgrid-signature";
import { rawSignatureToDer } from "./der-fixtures";

const TIMESTAMP = "1770146431";
const BODY = '[{"event":"delivered","email":"alex@example.com"}]';

interface KeyPair {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  pem: string;
}

async function generateKeyPair(): Promise<KeyPair> {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);

  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", pair.publicKey));
  let binary = "";
  for (const byte of spki) binary += String.fromCharCode(byte);
  const base64 = btoa(binary);

  return {
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
    pem: `-----BEGIN PUBLIC KEY-----\n${base64}\n-----END PUBLIC KEY-----\n`,
  };
}

async function signBody(keys: KeyPair, timestamp: string, body: string): Promise<string> {
  const signed = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keys.privateKey,
      new TextEncoder().encode(`${timestamp}${body}`),
    ),
  );
  const der = rawSignatureToDer(signed);
  let binary = "";
  for (const byte of der) binary += String.fromCharCode(byte);
  return btoa(binary);
}

describe("verifySendGridSignature", () => {
  it("accepts a signature over the timestamp and the raw body", async () => {
    const keys = await generateKeyPair();
    const signature = await signBody(keys, TIMESTAMP, BODY);
    const headers = new Headers({
      "x-twilio-email-event-webhook-signature": signature,
      "x-twilio-email-event-webhook-timestamp": TIMESTAMP,
    });

    await expect(verifySendGridSignature(BODY, headers, keys.pem)).resolves.toBe(true);
  });

  it("rejects a body that changed after signing", async () => {
    const keys = await generateKeyPair();
    const signature = await signBody(keys, TIMESTAMP, BODY);
    const headers = new Headers({
      "x-twilio-email-event-webhook-signature": signature,
      "x-twilio-email-event-webhook-timestamp": TIMESTAMP,
    });

    await expect(verifySendGridSignature(`${BODY} `, headers, keys.pem)).resolves.toBe(false);
  });

  it("rejects a signature made with another key", async () => {
    const keys = await generateKeyPair();
    const other = await generateKeyPair();
    const signature = await signBody(other, TIMESTAMP, BODY);
    const headers = new Headers({
      "x-twilio-email-event-webhook-signature": signature,
      "x-twilio-email-event-webhook-timestamp": TIMESTAMP,
    });

    await expect(verifySendGridSignature(BODY, headers, keys.pem)).resolves.toBe(false);
  });

  it("rejects a request without the signature headers", async () => {
    const keys = await generateKeyPair();

    await expect(verifySendGridSignature(BODY, new Headers(), keys.pem)).resolves.toBe(false);
  });

  it("rejects a malformed public key", async () => {
    const keys = await generateKeyPair();
    const signature = await signBody(keys, TIMESTAMP, BODY);
    const headers = new Headers({
      "x-twilio-email-event-webhook-signature": signature,
      "x-twilio-email-event-webhook-timestamp": TIMESTAMP,
    });

    await expect(verifySendGridSignature(BODY, headers, "not a pem")).resolves.toBe(false);
  });
});

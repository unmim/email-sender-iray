import { describe, it, expect } from "vitest";
import {
  buildMandrillSigningString,
  verifyMandrillSignature,
} from "@/lib/webhooks/mandrill-signature";

const AUTH_KEY = "gplJ8yWptFTqCoq5S1SHPA";
const REGISTERED_URL = "https://app.esiray.test/api/webhooks/mandrill/conn_001";
const BODY = "mandrill_events=%5B%7B%22event%22%3A%22open%22%7D%5D";

async function sign(url: string, body: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(AUTH_KEY),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(buildMandrillSigningString(url, body)),
  );
  let binary = "";
  for (const byte of new Uint8Array(mac)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

describe("buildMandrillSigningString", () => {
  it("prefixes the registered URL and appends the sorted parameters", () => {
    expect(buildMandrillSigningString(REGISTERED_URL, "b=2&a=1")).toBe(`${REGISTERED_URL}a1b2`);
  });

  it("uses the decoded parameter values", () => {
    expect(buildMandrillSigningString(REGISTERED_URL, "a=hello+world")).toBe(
      `${REGISTERED_URL}ahello world`,
    );
  });
});

describe("verifyMandrillSignature", () => {
  it("accepts a signature made with the registered URL", async () => {
    const signature = await sign(REGISTERED_URL, BODY);
    const headers = new Headers({ "x-mandrill-signature": signature });

    await expect(verifyMandrillSignature(BODY, headers, AUTH_KEY, [REGISTERED_URL])).resolves.toBe(
      true,
    );
  });

  it("accepts a signature made with another candidate URL", async () => {
    const signature = await sign("https://other.esiray.test/hook", BODY);
    const headers = new Headers({ "x-mandrill-signature": signature });

    await expect(
      verifyMandrillSignature(BODY, headers, AUTH_KEY, [
        REGISTERED_URL,
        "https://other.esiray.test/hook",
      ]),
    ).resolves.toBe(true);
  });

  it("rejects a signature made with an unknown URL", async () => {
    const signature = await sign("https://other.esiray.test/hook", BODY);
    const headers = new Headers({ "x-mandrill-signature": signature });

    await expect(verifyMandrillSignature(BODY, headers, AUTH_KEY, [REGISTERED_URL])).resolves.toBe(
      false,
    );
  });

  it("rejects a request without a signature header", async () => {
    await expect(
      verifyMandrillSignature(BODY, new Headers(), AUTH_KEY, [REGISTERED_URL]),
    ).resolves.toBe(false);
  });

  it("rejects a request without an auth key", async () => {
    const signature = await sign(REGISTERED_URL, BODY);
    const headers = new Headers({ "x-mandrill-signature": signature });

    await expect(verifyMandrillSignature(BODY, headers, "", [REGISTERED_URL])).resolves.toBe(false);
  });
});

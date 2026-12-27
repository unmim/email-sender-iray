import { describe, it, expect } from "vitest";
import { verifySharedSecret } from "@/lib/webhooks/shared-secret";

const SECRET = "esiray-webhook-secret";

function headersWith(value: string): Headers {
  return new Headers({ authorization: value });
}

describe("verifySharedSecret", () => {
  it("accepts a matching bearer token", () => {
    expect(verifySharedSecret(headersWith(`Bearer ${SECRET}`), SECRET)).toBe(true);
  });

  it("accepts a bearer token with extra whitespace", () => {
    expect(verifySharedSecret(headersWith(`Bearer   ${SECRET}`), SECRET)).toBe(true);
  });

  it("rejects a bearer token that does not match", () => {
    expect(verifySharedSecret(headersWith("Bearer wrong"), SECRET)).toBe(false);
  });

  it("accepts a basic credential whose password matches", () => {
    const encoded = btoa(`api:${SECRET}`);
    expect(verifySharedSecret(headersWith(`Basic ${encoded}`), SECRET)).toBe(true);
  });

  it("accepts a basic credential stored as the whole base64 value", () => {
    const encoded = btoa(`api:${SECRET}`);
    expect(verifySharedSecret(headersWith(`Basic ${encoded}`), encoded)).toBe(true);
  });

  it("rejects a basic credential whose password does not match", () => {
    const encoded = btoa("api:wrong");
    expect(verifySharedSecret(headersWith(`Basic ${encoded}`), SECRET)).toBe(false);
  });

  it("rejects a basic credential without a colon separator", () => {
    const encoded = btoa("nocolon");
    expect(verifySharedSecret(headersWith(`Basic ${encoded}`), SECRET)).toBe(false);
  });

  it("rejects a request without an Authorization header", () => {
    expect(verifySharedSecret(new Headers(), SECRET)).toBe(false);
  });

  it("rejects an unsupported authorization scheme", () => {
    expect(verifySharedSecret(headersWith(`Digest ${SECRET}`), SECRET)).toBe(false);
  });

  it("rejects an empty secret", () => {
    expect(verifySharedSecret(headersWith(`Bearer ${SECRET}`), "")).toBe(false);
  });
});

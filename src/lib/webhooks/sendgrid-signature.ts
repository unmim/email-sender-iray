import { concatBytes, decodeBase64 } from "./bytes";
import { derToRawEcdsaSignature } from "./asn1";

const SIGNATURE_HEADER = "x-twilio-email-event-webhook-signature";
const TIMESTAMP_HEADER = "x-twilio-email-event-webhook-timestamp";
const CURVES = ["P-256", "P-384", "P-521"] as const;

function curveSize(curve: (typeof CURVES)[number]): number {
  if (curve === "P-256") return 32;
  if (curve === "P-384") return 48;
  return 66;
}

function pemToDer(pem: string): Uint8Array | null {
  const base64 = pem
    .replace(/-----BEGIN [^-]+-----/g, "")
    .replace(/-----END [^-]+-----/g, "")
    .replace(/\s+/g, "");
  if (!base64) return null;
  return decodeBase64(base64);
}

/**
 * Verifies a Twilio SendGrid signed event webhook.
 *
 * The signed content is the timestamp header bytes followed by the exact raw
 * request body bytes. The signature is a base64-encoded ASN.1 DER ECDSA
 * signature; WebCrypto needs the fixed-width `r || s` form instead.
 *
 * SendGrid's documentation does not name the elliptic curve, so every curve
 * WebCrypto supports is tried and the one whose SPKI imports is used.
 */
export async function verifySendGridSignature(
  rawBody: string,
  headers: Headers,
  publicKeyPem: string,
): Promise<boolean> {
  const signature = headers.get(SIGNATURE_HEADER);
  const timestamp = headers.get(TIMESTAMP_HEADER);
  if (!signature || !timestamp || !publicKeyPem) return false;

  const signatureDer = decodeBase64(signature);
  const spki = pemToDer(publicKeyPem);
  if (!signatureDer || !spki) return false;

  const signed = concatBytes(
    new TextEncoder().encode(timestamp),
    new TextEncoder().encode(rawBody),
  );

  for (const curve of CURVES) {
    const raw = derToRawEcdsaSignature(signatureDer, curveSize(curve));
    if (!raw) continue;

    let key: CryptoKey;
    try {
      key = await crypto.subtle.importKey(
        "spki",
        spki,
        { name: "ECDSA", namedCurve: curve },
        false,
        ["verify"],
      );
    } catch {
      continue;
    }

    try {
      const valid = await crypto.subtle.verify(
        { name: "ECDSA", hash: "SHA-256" },
        key,
        raw,
        signed,
      );
      if (valid) return true;
    } catch {
      continue;
    }
  }

  return false;
}

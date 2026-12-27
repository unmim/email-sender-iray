import { sha256Hex } from "@/lib/crypto";

export interface SigV4Request {
  method: string;
  host: string;
  path: string;
  payload: string;
  region: string;
  service: string;
  accessKey: string;
  secretKey: string;
  amzDate: string;
  /**
   * The signed content type. `undefined` keeps the JSON default; `null`
   * omits the header, which a bodyless request (GET) must not sign.
   */
  contentType?: string | null;
}

export interface SigV4Authorization {
  authorization: string;
  payloadHash: string;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmacSha256(key: Uint8Array, data: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(data));
  return new Uint8Array(signature);
}

/**
 * Signs an AWS Signature Version 4 request.
 *
 * The signer lives in its own module so both the SES adapter and the
 * domain-record fetcher can use it without an import cycle.
 */
export async function signSigV4Request(request: SigV4Request): Promise<SigV4Authorization> {
  const dateStamp = request.amzDate.slice(0, 8);
  const payloadHash = await sha256Hex(request.payload);
  const contentType = request.contentType === undefined ? "application/json" : request.contentType;

  const signedHeaderEntries: Array<[string, string]> = [];
  if (contentType) signedHeaderEntries.push(["content-type", contentType]);
  signedHeaderEntries.push(["host", request.host]);
  signedHeaderEntries.push(["x-amz-content-sha256", payloadHash]);
  signedHeaderEntries.push(["x-amz-date", request.amzDate]);

  const canonicalHeaders = signedHeaderEntries.map(([key, value]) => `${key}:${value}\n`).join("");
  const signedHeaders = signedHeaderEntries.map(([key]) => key).join(";");
  const canonicalRequest = [
    request.method,
    request.path,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const credentialScope = `${dateStamp}/${request.region}/${request.service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    request.amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const secretBytes = new TextEncoder().encode(`AWS4${request.secretKey}`);
  const dateKey = await hmacSha256(secretBytes, dateStamp);
  const regionKey = await hmacSha256(dateKey, request.region);
  const serviceKey = await hmacSha256(regionKey, request.service);
  const signingKey = await hmacSha256(serviceKey, "aws4_request");
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return {
    authorization:
      `AWS4-HMAC-SHA256 Credential=${request.accessKey}/${credentialScope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    payloadHash,
  };
}

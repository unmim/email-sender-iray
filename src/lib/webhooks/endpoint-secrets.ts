import { decryptCredentials, encryptCredentials } from "../provider-credentials";

interface EncryptedEnvelope {
  ciphertext: unknown;
  iv: unknown;
  tag: unknown;
}

function looksEncrypted(value: string): boolean {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null) return false;
    const blob = parsed as EncryptedEnvelope;
    return (
      typeof blob.ciphertext === "string" &&
      typeof blob.iv === "string" &&
      typeof blob.tag === "string"
    );
  } catch {
    return false;
  }
}

export async function encryptEndpointSecret(plaintext: string): Promise<string> {
  return encryptCredentials({ secret: plaintext });
}

export async function readEndpointSecret(stored: string): Promise<string> {
  if (!looksEncrypted(stored)) {
    return stored;
  }
  const credentials = await decryptCredentials(stored);
  const secret = credentials.secret;
  if (!secret) {
    throw new Error("Encrypted webhook endpoint secret is empty");
  }
  return secret;
}

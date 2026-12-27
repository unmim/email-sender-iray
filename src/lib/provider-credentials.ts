/**
 * Provider credential encryption/decryption utilities.
 *
 * Provider credentials (API keys, secrets, domains) are stored as encrypted
 * blobs in the email_providers table. This module provides functions to
 * encrypt credentials before storage and decrypt them when needed for sending.
 *
 * The credentials are encrypted using the organization's master encryption key
 * (a single key for all organizations in MVP; per-org keys can be added later).
 */

import { encrypt, decrypt } from "./encryption";

/**
 * Encrypts a credentials object for storage.
 *
 * Typical credential shapes per provider:
 * - Resend: { api_key: "re_..." }
 * - SendGrid: { api_key: "SG..." }
 * - Mailgun: { api_key: "...", domain: "mg.example.com" }
 * - Postmark: { server_token: "..." }
 * - Brevo: { api_key: "..." }
 * - Mailjet: { public_key: "...", secret_key: "..." }
 * - SparkPost: { api_key: "..." }
 * - Mandrill: { api_key: "..." }
 * - SMTP2GO: { api_key: "..." }
 * - SES: { access_key: "...", secret_key: "...", region: "us-east-1" }
 *
 * @param credentials - The raw credentials object
 * @returns Encrypted blob as a JSON string
 */
export async function encryptCredentials(credentials: Record<string, string>): Promise<string> {
  const plaintext = JSON.stringify(credentials);
  return encrypt(plaintext);
}

/**
 * Decrypts credentials stored as an encrypted blob.
 *
 * @param encryptedBlob - The JSON string from encryptedCredentials column
 * @returns The parsed credentials object
 */
export async function decryptCredentials(encryptedBlob: string): Promise<Record<string, string>> {
  const plaintext = await decrypt(encryptedBlob);
  return JSON.parse(plaintext);
}

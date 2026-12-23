import { decodeBase64 } from "./bytes";
import { certificatesFromBytes, validateCertificateChain } from "./certificate-chain";
import { parseX509Certificate, type X509Certificate } from "./x509";
import type { TrustStore } from "./amazon-trust-store";

export interface SnsEnvelope {
  Type: string;
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  Subject?: string;
  SignatureVersion?: string;
  Signature?: string;
  SigningCertURL?: string;
  SubscribeURL?: string;
  Token?: string;
}

export interface VerifySnsOptions {
  /** Injectable clock so the freshness and validity checks are deterministic. */
  now?: number;
  /** Overrides the trust store the signing certificate is validated against. */
  trustStore?: TrustStore;
}

export interface SnsTopicArn {
  partition: string;
  region: string;
  accountId: string;
  topicName: string;
}

const CERTIFICATE_TTL_MS = 60 * 60 * 1000;
const CERTIFICATE_FETCH_TIMEOUT_MS = 5000;
const MAX_CERTIFICATE_BYTES = 64_000;
const MAX_MESSAGE_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_CLOCK_SKEW_MS = 15 * 60 * 1000;
const TOPIC_ARN_PATTERN =
  /^arn:(aws(?:-[a-z0-9-]+)?):sns:([a-z0-9-]+):(\d{12}):([A-Za-z0-9_.-]{1,256})$/;
const SIGNING_CERT_PATH_PATTERN = /^\/[A-Za-z0-9._-]+\.pem$/;
const DNS_SUFFIX_BY_PARTITION: Record<string, string> = {
  aws: ".amazonaws.com",
  "aws-cn": ".amazonaws.com.cn",
  "aws-us-gov": ".amazonaws.com",
  "aws-iso": ".c2s.ic.gov",
  "aws-iso-b": ".sc2s.sgov.gov",
};

interface SigningCertificate {
  leaf: X509Certificate;
  extraIssuerDer: Uint8Array[];
}

const certificateCache = new Map<string, { certificate: SigningCertificate; fetchedAt: number }>();

export function clearSnsCertificateCache(): void {
  certificateCache.clear();
}

/**
 * Parses an SNS topic ARN into its partition, region, account and topic name.
 */
export function parseSnsTopicArn(topicArn: string): SnsTopicArn | null {
  const match = TOPIC_ARN_PATTERN.exec(topicArn);
  if (!match) return null;

  const partition = match[1] ?? "";
  const region = match[2] ?? "";
  const accountId = match[3] ?? "";
  const topicName = match[4] ?? "";
  if (!partition || !region || !accountId || !topicName) return null;

  return { partition, region, accountId, topicName };
}

/**
 * The host names Amazon SNS may serve the signing certificate of a topic
 * from. The region comes from the topic ARN, so the certificate URL is
 * checked against an exact host instead of a pattern — a bucket that looks
 * like `sns.<region>` on S3 can never satisfy it.
 */
export function signingCertificateHosts(topic: SnsTopicArn): string[] {
  const suffix = DNS_SUFFIX_BY_PARTITION[topic.partition];
  if (!suffix) return [];
  return [`sns.${topic.region}${suffix}`, `sns-signing.${topic.region}${suffix}`];
}

function isAllowedSigningCertificateUrl(raw: string, expectedHosts: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }

  if (url.protocol !== "https:") return false;
  if (url.username || url.password) return false;
  if (url.port !== "" && url.port !== "443") return false;
  if (url.search !== "" || url.hash !== "") return false;
  if (!expectedHosts.includes(url.hostname.toLowerCase())) return false;
  return SIGNING_CERT_PATH_PATTERN.test(url.pathname);
}

/**
 * Rejects notifications that are too old to be a live delivery or that claim
 * to come from the future. Amazon retries HTTP/S deliveries for at most one
 * hour, so a day of slack keeps every legitimate retry inside the window;
 * anything older is a replay.
 */
function isFreshTimestamp(timestamp: string, now: number): boolean {
  const parsed = Date.parse(timestamp);
  if (Number.isNaN(parsed)) return false;
  if (parsed > now + MAX_CLOCK_SKEW_MS) return false;
  return now - parsed <= MAX_MESSAGE_AGE_MS;
}

/**
 * Builds the string Amazon SNS signs for a notification.
 *
 * The selected keys are sorted in bytewise order and rendered as
 * `Key\nValue\n`, with exactly one trailing newline after the last value.
 */
export function buildSnsSigningString(envelope: SnsEnvelope): string | null {
  let keys: string[];

  if (envelope.Type === "Notification") {
    keys = ["Message", "MessageId"];
    if (envelope.Subject) keys.push("Subject");
    keys.push("Timestamp", "TopicArn", "Type");
  } else if (
    envelope.Type === "SubscriptionConfirmation" ||
    envelope.Type === "UnsubscribeConfirmation"
  ) {
    keys = ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  } else {
    return null;
  }

  const values = envelope as unknown as Record<string, unknown>;
  let canonical = "";
  for (const key of keys) {
    const value = values[key];
    if (typeof value !== "string" || !value) return null;
    canonical += `${key}\n${value}\n`;
  }
  return canonical;
}

async function fetchSigningCertificate(url: string): Promise<SigningCertificate | null> {
  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(CERTIFICATE_FETCH_TIMEOUT_MS),
      headers: { Accept: "application/x-pem-file, application/pkix-cert, text/plain" },
    });
  } catch {
    return null;
  }

  if (!response.ok) return null;

  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0 || bytes.length > MAX_CERTIFICATE_BYTES) return null;

  const blocks = certificatesFromBytes(bytes);
  const leafDer = blocks[0];
  if (!leafDer) return null;

  const leaf = parseX509Certificate(leafDer);
  if (!leaf) return null;

  return { leaf, extraIssuerDer: blocks.slice(1) };
}

async function loadSigningCertificate(
  url: string,
  now: number,
): Promise<SigningCertificate | null> {
  const cached = certificateCache.get(url);
  if (cached && now - cached.fetchedAt < CERTIFICATE_TTL_MS) {
    return cached.certificate;
  }

  const certificate = await fetchSigningCertificate(url);
  if (!certificate) return null;

  certificateCache.set(url, { certificate, fetchedAt: now });
  return certificate;
}

async function verifyMessageSignature(
  certificate: X509Certificate,
  canonical: string,
  signature: Uint8Array,
  signatureVersion: string,
): Promise<boolean> {
  const hash = signatureVersion === "2" ? "SHA-256" : "SHA-1";

  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "spki",
      certificate.spki,
      { name: "RSASSA-PKCS1-v1_5", hash },
      false,
      ["verify"],
    );
  } catch {
    return false;
  }

  try {
    return await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      key,
      signature,
      new TextEncoder().encode(canonical),
    );
  } catch {
    return false;
  }
}

/**
 * Verifies the signature of an Amazon SNS notification envelope.
 *
 * The signing certificate is fetched over HTTPS from the exact Amazon SNS
 * host of the topic's region, and it is only accepted when it chains to a
 * pinned Amazon root certificate. The issuer name, the signature version and
 * the timestamp are checked before the certificate is downloaded.
 */
export async function verifySnsEnvelope(
  envelope: SnsEnvelope,
  options: VerifySnsOptions = {},
): Promise<boolean> {
  const now = options.now ?? Date.now();

  if (envelope.SignatureVersion !== "1" && envelope.SignatureVersion !== "2") return false;
  if (!envelope.Signature || !envelope.SigningCertURL) return false;
  if (!isFreshTimestamp(envelope.Timestamp, now)) return false;

  const topic = parseSnsTopicArn(envelope.TopicArn);
  if (!topic) return false;

  const expectedHosts = signingCertificateHosts(topic);
  if (expectedHosts.length === 0) return false;
  if (!isAllowedSigningCertificateUrl(envelope.SigningCertURL, expectedHosts)) return false;

  const canonical = buildSnsSigningString(envelope);
  if (!canonical) return false;

  const signature = decodeBase64(envelope.Signature);
  if (!signature) return false;

  const certificate = await loadSigningCertificate(envelope.SigningCertURL, now);
  if (!certificate) return false;

  const chainIsValid = await validateCertificateChain(certificate.leaf.der, {
    now,
    expectedHosts,
    extraIssuerDer: certificate.extraIssuerDer,
    ...(options.trustStore ? { trustStore: options.trustStore } : {}),
  });
  if (!chainIsValid) return false;

  return verifyMessageSignature(certificate.leaf, canonical, signature, envelope.SignatureVersion);
}

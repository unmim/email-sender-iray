import { decodeBase64 } from "./bytes";
import { AMAZON_TRUST_STORE, type TrustAnchor, type TrustStore } from "./amazon-trust-store";
import {
  normalizeDistinguishedName,
  OID_RSA_ENCRYPTION,
  OID_SHA1_WITH_RSA,
  OID_SHA256_WITH_RSA,
  parseX509Certificate,
  type X509Certificate,
} from "./x509";

const KEY_USAGE_KEY_CERT_SIGN = 5;
const ISSUER_FETCH_TIMEOUT_MS = 5000;
const MAX_ISSUER_BYTES = 64_000;
const AMAZON_TRUST_HOST = "amazontrust.com";
const PEM_BLOCK_PATTERN = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

export interface ChainValidationOptions {
  /** The instant the certificate validity windows are checked against. */
  now: number;
  /** The host names the leaf certificate may carry. */
  expectedHosts: readonly string[];
  /** The trust store to validate against — defaults to the Amazon trust store. */
  trustStore?: TrustStore;
  /** Extra certificates that arrived with the leaf certificate. */
  extraIssuerDer?: readonly Uint8Array[];
  /** Overrides how an issuer certificate named by the leaf is fetched. */
  fetchIssuer?: (url: string) => Promise<Uint8Array | null>;
}

interface LoadedAnchor {
  anchor: TrustAnchor;
  certificate: X509Certificate;
}

/** Splits a PEM document into the DER blocks of the certificates it carries. */
export function pemCertificateBlocks(text: string): Uint8Array[] {
  const blocks: Uint8Array[] = [];
  for (const match of text.matchAll(PEM_BLOCK_PATTERN)) {
    const base64 = match[0]
      .replace(/-----BEGIN CERTIFICATE-----/g, "")
      .replace(/-----END CERTIFICATE-----/g, "")
      .replace(/\s+/g, "");
    const der = decodeBase64(base64);
    if (der) blocks.push(der);
  }
  return blocks;
}

/** Reads the certificates from a response body that may be PEM or raw DER. */
export function certificatesFromBytes(bytes: Uint8Array): Uint8Array[] {
  const head = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart();
  if (head.startsWith("-----BEGIN CERTIFICATE-----")) {
    return pemCertificateBlocks(new TextDecoder().decode(bytes));
  }
  return bytes.length > 0 ? [bytes] : [];
}

/** Reads one certificate from a response body that may be PEM or raw DER. */
export function certificateFromBytes(bytes: Uint8Array): Uint8Array | null {
  return certificatesFromBytes(bytes)[0] ?? null;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function isWithinValidity(certificate: X509Certificate, now: number): boolean {
  const timestamp = now;
  return (
    timestamp >= certificate.notBefore.getTime() && timestamp <= certificate.notAfter.getTime()
  );
}

function matchesExpectedHost(
  certificate: X509Certificate,
  expectedHosts: readonly string[],
): boolean {
  const names = new Set(certificate.subjectAltNames);
  for (const host of expectedHosts) {
    if (names.has(host)) return true;
  }
  const commonName = certificate.subjectDn
    .split(",")
    .map((part) => part.trim())
    .find((part) => part.toUpperCase().startsWith("CN="))
    ?.slice(3)
    .trim()
    .toLowerCase();
  return commonName !== undefined && expectedHosts.includes(commonName);
}

function signatureHash(certificate: X509Certificate): "SHA-256" | "SHA-1" | null {
  if (certificate.signatureAlgorithmOid === OID_SHA256_WITH_RSA) return "SHA-256";
  if (certificate.signatureAlgorithmOid === OID_SHA1_WITH_RSA) return "SHA-1";
  return null;
}

/** Verifies that the issuer's public key signed the certificate's TBS bytes. */
export async function verifyCertificateSignature(
  certificate: X509Certificate,
  issuer: X509Certificate,
): Promise<boolean> {
  const hash = signatureHash(certificate);
  if (!hash) return false;
  if (issuer.publicKeyAlgorithmOid !== OID_RSA_ENCRYPTION) return false;

  let key: CryptoKey;
  try {
    key = await crypto.subtle.importKey(
      "spki",
      issuer.spki,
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
      certificate.signature,
      certificate.tbs,
    );
  } catch {
    return false;
  }
}

function isUsableAsIssuer(certificate: X509Certificate, now: number): boolean {
  if (!certificate.isCa) return false;
  if (!isWithinValidity(certificate, now)) return false;
  if (
    certificate.keyUsageBits.length > 0 &&
    !certificate.keyUsageBits.includes(KEY_USAGE_KEY_CERT_SIGN)
  ) {
    return false;
  }
  return true;
}

async function loadAnchors(trustStore: TrustStore, now: number): Promise<LoadedAnchor[]> {
  const loaded: LoadedAnchor[] = [];

  for (const anchor of trustStore.anchors) {
    const der = pemCertificateBlocks(anchor.pem)[0];
    if (!der) continue;
    const certificate = parseX509Certificate(der);
    if (!certificate) continue;
    if (!isUsableAsIssuer(certificate, now)) continue;

    const spkiHash = await sha256Hex(certificate.spki);
    if (spkiHash !== anchor.spkiSha256) continue;

    loaded.push({ anchor, certificate });
  }

  return loaded;
}

function normalizeIssuerUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }

  if (url.protocol === "http:") url.protocol = "https:";
  if (url.protocol !== "https:") return null;

  const host = url.hostname.toLowerCase();
  if (host !== AMAZON_TRUST_HOST && !host.endsWith(`.${AMAZON_TRUST_HOST}`)) return null;

  return url.toString();
}

async function defaultFetchIssuer(url: string): Promise<Uint8Array | null> {
  const normalized = normalizeIssuerUrl(url);
  if (!normalized) return null;

  try {
    const response = await fetch(normalized, {
      signal: AbortSignal.timeout(ISSUER_FETCH_TIMEOUT_MS),
      headers: {
        Accept: "application/pkix-cert, application/x-x509-ca-cert, application/octet-stream",
      },
    });
    if (!response.ok) return null;

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_ISSUER_BYTES) return null;
    return certificateFromBytes(bytes);
  } catch {
    return null;
  }
}

function loadKnownIssuers(
  trustStore: TrustStore,
  extraDer: readonly Uint8Array[],
): X509Certificate[] {
  const candidates: X509Certificate[] = [];

  for (const pem of trustStore.issuerPems) {
    const der = pemCertificateBlocks(pem)[0];
    if (!der) continue;
    const certificate = parseX509Certificate(der);
    if (certificate) candidates.push(certificate);
  }

  for (const der of extraDer) {
    const certificate = parseX509Certificate(der);
    if (certificate) candidates.push(certificate);
  }

  return candidates;
}

async function loadAiaIssuers(
  leaf: X509Certificate,
  fetchIssuer: (url: string) => Promise<Uint8Array | null>,
): Promise<X509Certificate[]> {
  const candidates: X509Certificate[] = [];

  for (const url of leaf.caIssuerUrls) {
    const der = await fetchIssuer(url);
    if (!der) continue;
    const certificate = parseX509Certificate(der);
    if (certificate) candidates.push(certificate);
  }

  return candidates;
}

async function pathExists(
  leaf: X509Certificate,
  issuers: readonly X509Certificate[],
  anchors: readonly LoadedAnchor[],
  now: number,
): Promise<boolean> {
  for (const issuer of issuers) {
    if (!isUsableAsIssuer(issuer, now)) continue;
    if (
      normalizeDistinguishedName(leaf.issuerDn) !== normalizeDistinguishedName(issuer.subjectDn)
    ) {
      continue;
    }
    if (!(await verifyCertificateSignature(leaf, issuer))) continue;

    for (const loaded of anchors) {
      const anchor = loaded.certificate;
      if (
        normalizeDistinguishedName(issuer.issuerDn) !== normalizeDistinguishedName(anchor.subjectDn)
      ) {
        continue;
      }
      if (await verifyCertificateSignature(issuer, anchor)) return true;
    }
  }

  return false;
}

/**
 * Validates that a signing certificate chains to a pinned Amazon root.
 *
 * The leaf has to be inside its validity window, must not be a CA, must use
 * RSA, must carry one of the expected host names and must be signed by an
 * intermediate that is itself signed by a pinned Amazon root certificate.
 */
export async function validateCertificateChain(
  leafDer: Uint8Array,
  options: ChainValidationOptions,
): Promise<boolean> {
  const leaf = parseX509Certificate(leafDer);
  if (!leaf) return false;
  if (!isWithinValidity(leaf, options.now)) return false;
  if (leaf.isCa) return false;
  if (leaf.publicKeyAlgorithmOid !== OID_RSA_ENCRYPTION) return false;
  if (!matchesExpectedHost(leaf, options.expectedHosts)) return false;

  const trustStore = options.trustStore ?? AMAZON_TRUST_STORE;
  const anchors = await loadAnchors(trustStore, options.now);
  if (anchors.length === 0) return false;

  const fetchIssuer = options.fetchIssuer ?? defaultFetchIssuer;
  const knownIssuers = loadKnownIssuers(trustStore, options.extraIssuerDer ?? []);
  if (await pathExists(leaf, knownIssuers, anchors, options.now)) return true;

  const aiaIssuers = await loadAiaIssuers(leaf, fetchIssuer);
  if (aiaIssuers.length === 0) return false;

  return pathExists(leaf, aiaIssuers, anchors, options.now);
}

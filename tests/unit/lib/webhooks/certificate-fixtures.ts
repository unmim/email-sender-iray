import type { TrustStore } from "@/lib/webhooks/amazon-trust-store";
import { buildCertificate, toPem } from "./der-fixtures";

export interface ChainMember {
  keyPair: CryptoKeyPair;
  der: Uint8Array;
  pem: string;
  spki: Uint8Array;
}

export interface TestCertificateChain {
  root: ChainMember;
  intermediate: ChainMember;
  leaf: ChainMember;
  trustStore: TrustStore;
}

export interface BuildChainOptions {
  rootSubjectDn?: string;
  intermediateSubjectDn?: string;
  intermediateIssuerDn?: string;
  intermediateKeyUsageBits?: number[];
  leafSubjectDn?: string;
  leafIssuerDn?: string;
  subjectAltNames?: string[];
  caIssuerUrls?: string[];
  notBefore?: Date;
  notAfter?: Date;
}

const DEFAULT_ROOT_DN = "C=US,O=Amazon,CN=Amazon Root CA 1";
const DEFAULT_INTERMEDIATE_DN = "C=US,O=Amazon,CN=Amazon RSA 2048 M01";

async function generateRsaKeyPair(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
}

async function toMember(keyPair: CryptoKeyPair, der: Uint8Array): Promise<ChainMember> {
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", keyPair.publicKey));
  return { keyPair, der, pem: toPem(der), spki };
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Builds a root certificate, an intermediate certificate and a leaf
 * certificate that chain together, so the chain validation can be exercised
 * without the Amazon certificates.
 */
export async function buildTestCertificateChain(
  options: BuildChainOptions = {},
): Promise<TestCertificateChain> {
  const rootDn = options.rootSubjectDn ?? DEFAULT_ROOT_DN;
  const intermediateDn = options.intermediateSubjectDn ?? DEFAULT_INTERMEDIATE_DN;
  const leafDn = options.leafSubjectDn ?? "CN=sns-signing.us-east-1.amazonaws.com";
  const notBefore = options.notBefore ?? new Date("2026-01-01T00:00:00.000Z");
  const notAfter = options.notAfter ?? new Date("2027-01-01T00:00:00.000Z");

  const rootKeys = await generateRsaKeyPair();
  const rootDer = await buildCertificate(
    new Uint8Array(await crypto.subtle.exportKey("spki", rootKeys.publicKey)),
    {
      subjectDn: rootDn,
      issuerDn: rootDn,
      notBefore,
      notAfter,
      isCa: true,
      keyUsageBits: [5, 6],
      serial: 1,
    },
    rootKeys.privateKey,
  );

  const intermediateKeys = await generateRsaKeyPair();
  const intermediateDer = await buildCertificate(
    new Uint8Array(await crypto.subtle.exportKey("spki", intermediateKeys.publicKey)),
    {
      subjectDn: intermediateDn,
      issuerDn: options.intermediateIssuerDn ?? rootDn,
      notBefore,
      notAfter,
      isCa: true,
      keyUsageBits: options.intermediateKeyUsageBits ?? [5, 6],
      serial: 2,
    },
    rootKeys.privateKey,
  );

  const leafKeys = await generateRsaKeyPair();
  const leafDer = await buildCertificate(
    new Uint8Array(await crypto.subtle.exportKey("spki", leafKeys.publicKey)),
    {
      subjectDn: leafDn,
      issuerDn: options.leafIssuerDn ?? intermediateDn,
      notBefore,
      notAfter,
      keyUsageBits: [0, 1],
      subjectAltNames: options.subjectAltNames ?? [
        "sns-signing.us-east-1.amazonaws.com",
        "sns.us-east-1.amazonaws.com",
      ],
      caIssuerUrls: options.caIssuerUrls,
      serial: 3,
    },
    intermediateKeys.privateKey,
  );

  const root = await toMember(rootKeys, rootDer);
  const intermediate = await toMember(intermediateKeys, intermediateDer);
  const leaf = await toMember(leafKeys, leafDer);

  return {
    root,
    intermediate,
    leaf,
    trustStore: {
      anchors: [
        {
          label: "Test Root CA",
          spkiSha256: await sha256Hex(root.spki),
          pem: root.pem,
        },
      ],
      issuerPems: [intermediate.pem],
    },
  };
}

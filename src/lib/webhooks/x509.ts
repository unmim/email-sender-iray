import {
  parseDer,
  readBitString,
  readBoolean,
  readOid,
  readStringValue,
  readTime,
  type DerNode,
} from "./asn1";

const TAG_BIT_STRING = 0x03;
const TAG_OCTET_STRING = 0x04;
const TAG_SEQUENCE = 0x30;
const TAG_SET = 0x31;
const TAG_CONTEXT_0 = 0xa0;
const TAG_CONTEXT_3 = 0xa3;
const TAG_DNS_NAME = 0x82;
const TAG_URI = 0x86;

export const OID_RSA_ENCRYPTION = "1.2.840.113549.1.1.1";
export const OID_SHA1_WITH_RSA = "1.2.840.113549.1.1.5";
export const OID_SHA256_WITH_RSA = "1.2.840.113549.1.1.11";
export const OID_BASIC_CONSTRAINTS = "2.5.29.19";
export const OID_KEY_USAGE = "2.5.29.15";
export const OID_SUBJECT_ALT_NAME = "2.5.29.17";
export const OID_AUTHORITY_INFO_ACCESS = "1.3.6.1.5.5.7.1.1";
export const OID_CA_ISSUERS = "1.3.6.1.5.5.7.48.2";

const DN_SHORT_NAMES: Record<string, string> = {
  "2.5.4.3": "CN",
  "2.5.4.6": "C",
  "2.5.4.7": "L",
  "2.5.4.8": "ST",
  "2.5.4.10": "O",
  "2.5.4.11": "OU",
};

export interface X509Certificate {
  /** The complete DER encoding of the certificate. */
  der: Uint8Array;
  /** The signed TBSCertificate bytes. */
  tbs: Uint8Array;
  /** The signature the issuer produced over `tbs`. */
  signature: Uint8Array;
  /** The signature algorithm OID, e.g. `1.2.840.113549.1.1.11`. */
  signatureAlgorithmOid: string;
  /** The issuer distinguished name, e.g. `C=US,O=Amazon,CN=Amazon RSA 2048 M01`. */
  issuerDn: string;
  /** The subject distinguished name. */
  subjectDn: string;
  /** The SubjectPublicKeyInfo bytes. */
  spki: Uint8Array;
  /** The public key algorithm OID, e.g. `1.2.840.113549.1.1.1` for RSA. */
  publicKeyAlgorithmOid: string;
  notBefore: Date;
  notAfter: Date;
  /** True when the basicConstraints extension marks the certificate as a CA. */
  isCa: boolean;
  /** The set bit positions of the keyUsage extension (5 = keyCertSign). */
  keyUsageBits: number[];
  /** The dNSName entries of the subjectAltName extension. */
  subjectAltNames: string[];
  /** The caIssuers access locations of the authorityInfoAccess extension. */
  caIssuerUrls: string[];
}

function readName(node: DerNode): string {
  const parts: string[] = [];

  for (const rdn of node.children) {
    if (rdn.tag !== TAG_SET) continue;
    for (const attribute of rdn.children) {
      if (attribute.tag !== TAG_SEQUENCE) continue;
      const type = attribute.children[0];
      const value = attribute.children[1];
      if (!type || !value) continue;
      const oid = readOid(type);
      if (!oid) continue;
      parts.push(`${DN_SHORT_NAMES[oid] ?? oid}=${readStringValue(value) ?? ""}`);
    }
  }

  return parts.join(",");
}

function readExtensions(tbs: DerNode): Map<string, Uint8Array> {
  const extensions = new Map<string, Uint8Array>();
  const container = tbs.children.find((child) => child.tag === TAG_CONTEXT_3);
  const sequence = container?.children[0];
  if (!sequence || sequence.tag !== TAG_SEQUENCE) return extensions;

  for (const extension of sequence.children) {
    if (extension.tag !== TAG_SEQUENCE) continue;
    const id = extension.children[0] ? readOid(extension.children[0]) : null;
    if (!id) continue;
    const value = extension.children.find((child) => child.tag === TAG_OCTET_STRING);
    if (!value) continue;
    extensions.set(id, value.content);
  }

  return extensions;
}

function readBasicConstraints(value: Uint8Array): boolean {
  const parsed = parseDer(value);
  if (!parsed || parsed.node.tag !== TAG_SEQUENCE) return false;
  const first = parsed.node.children[0];
  if (!first) return false;
  return readBoolean(first);
}

function readKeyUsage(value: Uint8Array): number[] {
  const parsed = parseDer(value);
  if (!parsed) return [];
  const bitString = readBitString(parsed.node);
  if (!bitString) return [];

  const bits: number[] = [];
  for (let index = 0; index < bitString.bytes.length * 8; index += 1) {
    const byte = bitString.bytes[index >> 3] ?? 0;
    if ((byte & (0x80 >> (index & 7))) !== 0) bits.push(index);
  }
  return bits;
}

function readSubjectAltNames(value: Uint8Array): string[] {
  const parsed = parseDer(value);
  if (!parsed || parsed.node.tag !== TAG_SEQUENCE) return [];

  const names: string[] = [];
  for (const entry of parsed.node.children) {
    if (entry.tag !== TAG_DNS_NAME) continue;
    names.push(new TextDecoder().decode(entry.content).trim().toLowerCase());
  }
  return names;
}

function readCaIssuerUrls(value: Uint8Array): string[] {
  const parsed = parseDer(value);
  if (!parsed || parsed.node.tag !== TAG_SEQUENCE) return [];

  const urls: string[] = [];
  for (const description of parsed.node.children) {
    if (description.tag !== TAG_SEQUENCE) continue;
    const method = description.children[0];
    const location = description.children[1];
    if (!method || !location) continue;
    if (readOid(method) !== OID_CA_ISSUERS) continue;
    if (location.tag !== TAG_URI) continue;
    urls.push(new TextDecoder().decode(location.content).trim());
  }
  return urls;
}

function readAlgorithmOid(node: DerNode | undefined): string | null {
  if (!node || node.tag !== TAG_SEQUENCE) return null;
  const oid = node.children[0];
  return oid ? readOid(oid) : null;
}

/**
 * Parses an X.509 certificate.
 *
 * WebCrypto cannot import a certificate — only a bare SubjectPublicKeyInfo —
 * so the pieces a chain validation needs (the signed TBS bytes, the issuer
 * and subject names, the signature algorithm and the extensions) are read
 * straight out of the DER encoding.
 */
export function parseX509Certificate(der: Uint8Array): X509Certificate | null {
  const parsed = parseDer(der);
  if (!parsed || parsed.node.tag !== TAG_SEQUENCE) return null;

  const certificate = parsed.node;
  const tbs = certificate.children[0];
  const signatureAlgorithm = certificate.children[1];
  const signatureValue = certificate.children[2];
  if (!tbs || tbs.tag !== TAG_SEQUENCE) return null;
  if (!signatureValue || signatureValue.tag !== TAG_BIT_STRING) return null;

  const hasVersion = tbs.children[0]?.tag === TAG_CONTEXT_0;
  const offset = hasVersion ? 6 : 5;
  const issuer = tbs.children[hasVersion ? 3 : 2];
  const validity = tbs.children[hasVersion ? 4 : 3];
  const subject = tbs.children[hasVersion ? 5 : 4];
  const spki = tbs.children[offset];
  if (!issuer || !validity || !subject || !spki) return null;
  if (spki.tag !== TAG_SEQUENCE) return null;

  const notBeforeNode = validity.children[0];
  const notAfterNode = validity.children[1];
  if (!notBeforeNode || !notAfterNode) return null;

  const notBefore = readTime(notBeforeNode);
  const notAfter = readTime(notAfterNode);
  if (!notBefore || !notAfter) return null;

  const signatureBits = readBitString(signatureValue);
  const signatureAlgorithmOid = readAlgorithmOid(signatureAlgorithm);
  const publicKeyAlgorithmOid = readAlgorithmOid(spki.children[0]);
  if (!signatureBits || !signatureAlgorithmOid || !publicKeyAlgorithmOid) return null;

  const extensions = readExtensions(tbs);
  const basicConstraints = extensions.get(OID_BASIC_CONSTRAINTS);
  const keyUsage = extensions.get(OID_KEY_USAGE);
  const subjectAltName = extensions.get(OID_SUBJECT_ALT_NAME);
  const authorityInfoAccess = extensions.get(OID_AUTHORITY_INFO_ACCESS);

  return {
    der,
    tbs: tbs.bytes,
    signature: signatureBits.bytes,
    signatureAlgorithmOid,
    issuerDn: readName(issuer),
    subjectDn: readName(subject),
    spki: spki.bytes,
    publicKeyAlgorithmOid,
    notBefore,
    notAfter,
    isCa: basicConstraints ? readBasicConstraints(basicConstraints) : false,
    keyUsageBits: keyUsage ? readKeyUsage(keyUsage) : [],
    subjectAltNames: subjectAltName ? readSubjectAltNames(subjectAltName) : [],
    caIssuerUrls: authorityInfoAccess ? readCaIssuerUrls(authorityInfoAccess) : [],
  };
}

/**
 * Normalizes a distinguished name so two names can be compared regardless of
 * the case and the spacing their encoders used.
 */
export function normalizeDistinguishedName(name: string): string {
  return name
    .split(",")
    .map((part) => part.trim().replace(/\s+/g, " "))
    .join(",")
    .toUpperCase();
}

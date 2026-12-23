function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    merged.set(part, offset);
    offset += part.length;
  }
  return merged;
}

export function encodeLength(length: number): Uint8Array {
  if (length < 0x80) return new Uint8Array([length]);

  const bytes: number[] = [];
  let value = length;
  while (value > 0) {
    bytes.unshift(value & 0xff);
    value = Math.floor(value / 256);
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

export function encodeTlv(tag: number, content: Uint8Array): Uint8Array {
  return concat([new Uint8Array([tag]), encodeLength(content.length), content]);
}

export function encodeSequence(parts: Uint8Array[]): Uint8Array {
  return encodeTlv(0x30, concat(parts));
}

export function encodeSet(parts: Uint8Array[]): Uint8Array {
  return encodeTlv(0x31, concat(parts));
}

export function encodeInteger(magnitude: Uint8Array): Uint8Array {
  const needsPad = ((magnitude[0] ?? 0) & 0x80) !== 0;
  const content = needsPad ? concat([new Uint8Array([0]), magnitude]) : magnitude;
  return encodeTlv(0x02, content);
}

export function encodeOid(bytes: number[]): Uint8Array {
  return encodeTlv(0x06, new Uint8Array(bytes));
}

export function encodeUtf8String(text: string): Uint8Array {
  return encodeTlv(0x0c, new TextEncoder().encode(text));
}

export function encodeIa5String(text: string): Uint8Array {
  return encodeTlv(0x16, new TextEncoder().encode(text));
}

export function encodeBoolean(value: boolean): Uint8Array {
  return encodeTlv(0x01, new Uint8Array([value ? 0xff : 0x00]));
}

export function encodeOctetString(content: Uint8Array): Uint8Array {
  return encodeTlv(0x04, content);
}

export function encodeBitString(content: Uint8Array): Uint8Array {
  return encodeTlv(0x03, concat([new Uint8Array([0]), content]));
}

export function encodeUtcTime(date: Date): Uint8Array {
  const pad = (value: number) => String(value).padStart(2, "0");
  const text =
    `${pad(date.getUTCFullYear() % 100)}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
  return encodeTlv(0x17, new TextEncoder().encode(text));
}

export function toPem(der: Uint8Array, label = "CERTIFICATE"): string {
  let binary = "";
  for (const byte of der) binary += String.fromCharCode(byte);
  const base64 = btoa(binary);
  const lines = base64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join("\n")}\n-----END ${label}-----\n`;
}

const DN_OIDS: Record<string, number[]> = {
  CN: [0x55, 0x04, 0x03],
  C: [0x55, 0x04, 0x06],
  L: [0x55, 0x04, 0x07],
  ST: [0x55, 0x04, 0x08],
  O: [0x55, 0x04, 0x0a],
  OU: [0x55, 0x04, 0x0b],
};

const OID_SHA256_WITH_RSA = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b];
const OID_BASIC_CONSTRAINTS = [0x55, 0x1d, 0x13];
const OID_KEY_USAGE = [0x55, 0x1d, 0x0f];
const OID_SUBJECT_ALT_NAME = [0x55, 0x1d, 0x11];
const OID_AUTHORITY_INFO_ACCESS = [0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x01, 0x01];
const OID_CA_ISSUERS = [0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x30, 0x02];

/** Encodes a distinguished name such as `C=US,O=Amazon,CN=Amazon Root CA 1`. */
export function encodeName(dn: string): Uint8Array {
  const rdns = dn.split(",").map((part) => {
    const [key, ...rest] = part.trim().split("=");
    const oid = DN_OIDS[key?.toUpperCase() ?? ""];
    if (!oid) throw new Error(`Unsupported distinguished name attribute: ${key}`);
    return encodeSet([encodeSequence([encodeOid(oid), encodeUtf8String(rest.join("="))])]);
  });
  return encodeSequence(rdns);
}

export interface CertificateOptions {
  subjectDn: string;
  issuerDn: string;
  notBefore: Date;
  notAfter: Date;
  isCa?: boolean;
  keyUsageBits?: number[];
  subjectAltNames?: string[];
  caIssuerUrls?: string[];
  serial?: number;
}

function encodeKeyUsage(bits: number[]): Uint8Array {
  const highest = Math.max(...bits);
  const bytes = new Uint8Array(Math.floor(highest / 8) + 1);
  for (const bit of bits) {
    const index = bit >> 3;
    bytes[index] = (bytes[index] ?? 0) | (0x80 >> (bit & 7));
  }
  const unused = 7 - (highest % 8);
  return encodeTlv(0x03, concat([new Uint8Array([unused]), bytes]));
}

function encodeSubjectAltNames(hosts: string[]): Uint8Array {
  return encodeSequence(hosts.map((host) => encodeTlv(0x82, new TextEncoder().encode(host))));
}

function encodeAuthorityInfoAccess(urls: string[]): Uint8Array {
  return encodeSequence(
    urls.map((url) =>
      encodeSequence([encodeOid(OID_CA_ISSUERS), encodeTlv(0x86, new TextEncoder().encode(url))]),
    ),
  );
}

function buildExtensions(options: CertificateOptions): Uint8Array[] {
  const extensions: Uint8Array[] = [];

  if (options.isCa) {
    extensions.push(
      encodeSequence([
        encodeOid(OID_BASIC_CONSTRAINTS),
        encodeOctetString(encodeSequence([encodeBoolean(true)])),
      ]),
    );
  }

  if (options.keyUsageBits && options.keyUsageBits.length > 0) {
    extensions.push(
      encodeSequence([
        encodeOid(OID_KEY_USAGE),
        encodeOctetString(encodeKeyUsage(options.keyUsageBits)),
      ]),
    );
  }

  if (options.subjectAltNames && options.subjectAltNames.length > 0) {
    extensions.push(
      encodeSequence([
        encodeOid(OID_SUBJECT_ALT_NAME),
        encodeOctetString(encodeSubjectAltNames(options.subjectAltNames)),
      ]),
    );
  }

  if (options.caIssuerUrls && options.caIssuerUrls.length > 0) {
    extensions.push(
      encodeSequence([
        encodeOid(OID_AUTHORITY_INFO_ACCESS),
        encodeOctetString(encodeAuthorityInfoAccess(options.caIssuerUrls)),
      ]),
    );
  }

  return extensions;
}

/**
 * Builds an X.509 certificate carrying the given SubjectPublicKeyInfo and
 * signs its TBSCertificate with the issuer's private key.
 *
 * A self-signed certificate passes its own private key as the issuer key.
 */
export async function buildCertificate(
  spki: Uint8Array,
  options: CertificateOptions,
  issuerPrivateKey: CryptoKey,
): Promise<Uint8Array> {
  const algorithm = encodeSequence([encodeOid(OID_SHA256_WITH_RSA), new Uint8Array([0x05, 0x00])]);

  const validity = encodeSequence([
    encodeUtcTime(options.notBefore),
    encodeUtcTime(options.notAfter),
  ]);

  const version = encodeTlv(0xa0, encodeInteger(new Uint8Array([2])));
  const serial = encodeInteger(new Uint8Array([options.serial ?? 1]));

  const parts: Uint8Array[] = [
    version,
    serial,
    algorithm,
    encodeName(options.issuerDn),
    validity,
    encodeName(options.subjectDn),
    spki,
  ];

  const extensions = buildExtensions(options);
  if (extensions.length > 0) parts.push(encodeTlv(0xa3, encodeSequence(extensions)));

  const tbs = encodeSequence(parts);
  const signature = await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, issuerPrivateKey, tbs);

  return encodeSequence([tbs, algorithm, encodeBitString(new Uint8Array(signature))]);
}

/**
 * Converts the raw `r || s` signature WebCrypto produces into the ASN.1 DER
 * form SendGrid sends.
 */
export function rawSignatureToDer(raw: Uint8Array): Uint8Array {
  const half = raw.length / 2;
  const r = raw.subarray(0, half);
  const s = raw.subarray(half);
  return encodeSequence([encodeInteger(r), encodeInteger(s)]);
}

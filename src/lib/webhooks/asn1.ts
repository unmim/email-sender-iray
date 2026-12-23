const TAG_BOOLEAN = 0x01;
const TAG_INTEGER = 0x02;
const TAG_BIT_STRING = 0x03;
const TAG_OID = 0x06;
const TAG_SEQUENCE = 0x30;
const TAG_UTC_TIME = 0x17;
const TAG_GENERALIZED_TIME = 0x18;

export interface DerNode {
  tag: number;
  constructed: boolean;
  content: Uint8Array;
  bytes: Uint8Array;
  children: DerNode[];
}

function readNode(bytes: Uint8Array, offset: number): { node: DerNode; next: number } | null {
  if (offset + 2 > bytes.length) return null;

  const tag = bytes[offset] ?? 0;
  let cursor = offset + 1;

  const lengthByte = bytes[cursor];
  if (lengthByte === undefined) return null;
  cursor += 1;

  let length: number;
  if ((lengthByte & 0x80) === 0) {
    length = lengthByte;
  } else {
    const lengthBytes = lengthByte & 0x7f;
    if (lengthBytes === 0 || lengthBytes > 4) return null;
    if (cursor + lengthBytes > bytes.length) return null;
    length = 0;
    for (let index = 0; index < lengthBytes; index += 1) {
      length = length * 256 + (bytes[cursor + index] ?? 0);
    }
    cursor += lengthBytes;
  }

  if (cursor + length > bytes.length) return null;

  const content = bytes.subarray(cursor, cursor + length);
  const node: DerNode = {
    tag,
    constructed: (tag & 0x20) !== 0,
    content,
    bytes: bytes.subarray(offset, cursor + length),
    children: [],
  };

  if (node.constructed) {
    let inner = 0;
    while (inner < content.length) {
      const child = readNode(content, inner);
      if (!child) return null;
      node.children.push(child.node);
      inner = child.next;
    }
  }

  return { node, next: cursor + length };
}

/**
 * Parses one DER-encoded value and returns it together with the offset just
 * past it. Returns null for anything that is not well-formed DER.
 */
export function parseDer(bytes: Uint8Array, offset = 0): { node: DerNode; next: number } | null {
  return readNode(bytes, offset);
}

function unsignedInteger(content: Uint8Array): Uint8Array | null {
  if (content.length === 0) return null;
  if (((content[0] ?? 0) & 0x80) !== 0) return null;

  let start = 0;
  while (start < content.length - 1 && (content[start] ?? 0) === 0) start += 1;
  return content.subarray(start);
}

/**
 * Converts an ASN.1 DER ECDSA signature (`SEQUENCE { INTEGER r, INTEGER s }`)
 * into the fixed-width `r || s` form WebCrypto expects.
 */
export function derToRawEcdsaSignature(der: Uint8Array, size: number): Uint8Array | null {
  const parsed = parseDer(der);
  if (!parsed) return null;

  const sequence = parsed.node;
  if (sequence.tag !== TAG_SEQUENCE || sequence.children.length !== 2) return null;

  const rNode = sequence.children[0];
  const sNode = sequence.children[1];
  if (!rNode || !sNode) return null;
  if (rNode.tag !== TAG_INTEGER || sNode.tag !== TAG_INTEGER) return null;

  const r = unsignedInteger(rNode.content);
  const s = unsignedInteger(sNode.content);
  if (!r || !s) return null;
  if (r.length > size || s.length > size) return null;

  const raw = new Uint8Array(size * 2);
  raw.set(r, size - r.length);
  raw.set(s, size * 2 - s.length);
  return raw;
}

/** Decodes an OBJECT IDENTIFIER into its dotted decimal form. */
export function readOid(node: DerNode): string | null {
  if (node.tag !== TAG_OID) return null;

  const values: number[] = [];
  let value = 0;
  let pending = false;
  for (const byte of node.content) {
    value = value * 128 + (byte & 0x7f);
    pending = (byte & 0x80) !== 0;
    if (!pending) {
      values.push(value);
      value = 0;
    }
  }
  if (pending || values.length === 0) return null;

  const first = values[0] ?? 0;
  const firstArc = Math.min(Math.floor(first / 40), 2);
  return [firstArc, first - firstArc * 40, ...values.slice(1)].join(".");
}

/** Reads a DER BOOLEAN. A missing value is false. */
export function readBoolean(node: DerNode): boolean {
  if (node.tag !== TAG_BOOLEAN) return false;
  return (node.content[0] ?? 0) !== 0;
}

/** Reads a BIT STRING and returns its payload bits plus the unused bit count. */
export function readBitString(node: DerNode): { bytes: Uint8Array; unusedBits: number } | null {
  if (node.tag !== TAG_BIT_STRING || node.content.length < 1) return null;

  const unusedBits = node.content[0] ?? 0;
  if (unusedBits > 7) return null;

  return { bytes: node.content.subarray(1), unusedBits };
}

/**
 * Reads a directory string. PrintableString, UTF8String, IA5String and
 * TeletexString are decoded as UTF-8; BMPString is decoded as UTF-16BE.
 */
export function readStringValue(node: DerNode): string | null {
  if (node.tag === 0x0c || node.tag === 0x13 || node.tag === 0x14 || node.tag === 0x16) {
    return new TextDecoder().decode(node.content);
  }
  if (node.tag === 0x1e) {
    return new TextDecoder("utf-16be").decode(node.content);
  }
  return null;
}

/** Reads a UTCTime or GeneralizedTime value. */
export function readTime(node: DerNode): Date | null {
  const text = new TextDecoder().decode(node.content);

  if (node.tag === TAG_UTC_TIME) {
    const match = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(Z|[+-]\d{4})$/.exec(text);
    if (!match) return null;
    const year = Number(match[1]);
    const fullYear = year >= 50 ? 1900 + year : 2000 + year;
    return buildDate(
      fullYear,
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] ?? "0"),
      match[7] ?? "Z",
    );
  }

  if (node.tag === TAG_GENERALIZED_TIME) {
    const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(Z|[+-]\d{4})$/.exec(text);
    if (!match) return null;
    return buildDate(
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6] ?? "0"),
      match[7] ?? "Z",
    );
  }

  return null;
}

function buildDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  zone: string,
): Date | null {
  const utc = Date.UTC(year, month - 1, day, hour, minute, second);
  if (Number.isNaN(utc)) return null;

  if (zone === "Z") return new Date(utc);

  const sign = zone.startsWith("-") ? -1 : 1;
  const offsetHours = Number(zone.slice(1, 3));
  const offsetMinutes = Number(zone.slice(3, 5));
  return new Date(utc - sign * (offsetHours * 60 + offsetMinutes) * 60_000);
}

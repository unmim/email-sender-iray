import { describe, it, expect, vi, afterEach } from "vitest";
import {
  certificatesFromBytes,
  pemCertificateBlocks,
  validateCertificateChain,
  verifyCertificateSignature,
} from "@/lib/webhooks/certificate-chain";
import { parseX509Certificate } from "@/lib/webhooks/x509";
import { buildTestCertificateChain } from "./certificate-fixtures";

const NOW = new Date("2026-06-01T00:00:00.000Z").getTime();
const EXPECTED_HOSTS = ["sns.us-east-1.amazonaws.com", "sns-signing.us-east-1.amazonaws.com"];
const AIA_URL = "https://crt.test.amazontrust.com/r2m01.cer";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("pemCertificateBlocks", () => {
  it("reads every certificate of a PEM document", async () => {
    const chain = await buildTestCertificateChain();

    const blocks = pemCertificateBlocks(`${chain.root.pem}${chain.intermediate.pem}`);

    expect(blocks).toHaveLength(2);
  });

  it("returns no blocks for a document without a certificate", () => {
    expect(pemCertificateBlocks("not a certificate")).toEqual([]);
  });
});

describe("certificatesFromBytes", () => {
  it("reads a PEM document", async () => {
    const chain = await buildTestCertificateChain();

    const blocks = certificatesFromBytes(new TextEncoder().encode(chain.leaf.pem));

    expect(blocks).toHaveLength(1);
    expect(parseX509Certificate(blocks[0]!)).not.toBeNull();
  });

  it("reads a raw DER certificate", async () => {
    const chain = await buildTestCertificateChain();

    const blocks = certificatesFromBytes(chain.leaf.der);

    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toEqual(chain.leaf.der);
  });

  it("returns no certificates for an empty body", () => {
    expect(certificatesFromBytes(new Uint8Array())).toEqual([]);
  });
});

describe("verifyCertificateSignature", () => {
  it("accepts a signature the issuer produced", async () => {
    const chain = await buildTestCertificateChain();
    const leaf = parseX509Certificate(chain.leaf.der)!;
    const intermediate = parseX509Certificate(chain.intermediate.der)!;

    await expect(verifyCertificateSignature(leaf, intermediate)).resolves.toBe(true);
  });

  it("rejects a signature the issuer did not produce", async () => {
    const chain = await buildTestCertificateChain();
    const other = await buildTestCertificateChain();
    const leaf = parseX509Certificate(chain.leaf.der)!;
    const intermediate = parseX509Certificate(other.intermediate.der)!;

    await expect(verifyCertificateSignature(leaf, intermediate)).resolves.toBe(false);
  });
});

describe("validateCertificateChain", () => {
  it("accepts a chain that ends in a pinned root", async () => {
    const chain = await buildTestCertificateChain();

    await expect(
      validateCertificateChain(chain.leaf.der, {
        now: NOW,
        expectedHosts: EXPECTED_HOSTS,
        trustStore: chain.trustStore,
      }),
    ).resolves.toBe(true);
  });

  it("fetches the issuer from the authority information access when it is not embedded", async () => {
    const chain = await buildTestCertificateChain({ caIssuerUrls: [AIA_URL] });
    const fetchIssuer = vi.fn(async () => chain.intermediate.der);

    await expect(
      validateCertificateChain(chain.leaf.der, {
        now: NOW,
        expectedHosts: EXPECTED_HOSTS,
        trustStore: { anchors: chain.trustStore.anchors, issuerPems: [] },
        fetchIssuer,
      }),
    ).resolves.toBe(true);
    expect(fetchIssuer).toHaveBeenCalledWith(AIA_URL);
  });

  it("rejects a chain whose issuer can only be fetched from an untrusted host", async () => {
    const chain = await buildTestCertificateChain({
      caIssuerUrls: ["https://attacker.example.com/intermediate.cer"],
    });

    await expect(
      validateCertificateChain(chain.leaf.der, {
        now: NOW,
        expectedHosts: EXPECTED_HOSTS,
        trustStore: { anchors: chain.trustStore.anchors, issuerPems: [] },
      }),
    ).resolves.toBe(false);
  });

  it("upgrades an insecure authority information access location to https", async () => {
    const chain = await buildTestCertificateChain({
      caIssuerUrls: ["http://crt.test.amazontrust.com/r2m01.cer"],
    });
    const fetchMock = vi.fn(async () => new Response(chain.intermediate.pem, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      validateCertificateChain(chain.leaf.der, {
        now: NOW,
        expectedHosts: EXPECTED_HOSTS,
        trustStore: { anchors: chain.trustStore.anchors, issuerPems: [] },
      }),
    ).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://crt.test.amazontrust.com/r2m01.cer",
      expect.anything(),
    );
  });

  it("rejects a chain whose root does not match the published pin", async () => {
    const chain = await buildTestCertificateChain();

    await expect(
      validateCertificateChain(chain.leaf.der, {
        now: NOW,
        expectedHosts: EXPECTED_HOSTS,
        trustStore: {
          anchors: [{ ...chain.trustStore.anchors[0]!, spkiSha256: "00".repeat(32) }],
          issuerPems: chain.trustStore.issuerPems,
        },
      }),
    ).resolves.toBe(false);
  });

  it("rejects an intermediate that is not allowed to sign certificates", async () => {
    const chain = await buildTestCertificateChain({ intermediateKeyUsageBits: [0, 1] });

    await expect(
      validateCertificateChain(chain.leaf.der, {
        now: NOW,
        expectedHosts: EXPECTED_HOSTS,
        trustStore: chain.trustStore,
      }),
    ).resolves.toBe(false);
  });

  it("rejects a chain whose issuer name does not match the leaf", async () => {
    const chain = await buildTestCertificateChain({
      leafIssuerDn: "C=US,O=Amazon,CN=Some Other Intermediate",
    });

    await expect(
      validateCertificateChain(chain.leaf.der, {
        now: NOW,
        expectedHosts: EXPECTED_HOSTS,
        trustStore: chain.trustStore,
      }),
    ).resolves.toBe(false);
  });

  it("rejects a certificate authority as the signing certificate", async () => {
    const chain = await buildTestCertificateChain();

    await expect(
      validateCertificateChain(chain.intermediate.der, {
        now: NOW,
        expectedHosts: EXPECTED_HOSTS,
        trustStore: chain.trustStore,
      }),
    ).resolves.toBe(false);
  });

  it("rejects a value that is not a certificate", async () => {
    await expect(
      validateCertificateChain(new Uint8Array([0x02, 0x01, 0x01]), {
        now: NOW,
        expectedHosts: EXPECTED_HOSTS,
      }),
    ).resolves.toBe(false);
  });
});

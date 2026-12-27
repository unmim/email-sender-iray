import { describe, it, expect } from "vitest";
import {
  normalizeDistinguishedName,
  OID_RSA_ENCRYPTION,
  OID_SHA256_WITH_RSA,
  parseX509Certificate,
} from "@/lib/webhooks/x509";
import { buildTestCertificateChain } from "./certificate-fixtures";

describe("parseX509Certificate", () => {
  it("reads the public key, the validity window and the names", async () => {
    const chain = await buildTestCertificateChain();
    const certificate = parseX509Certificate(chain.leaf.der);

    expect(certificate).not.toBeNull();
    expect(certificate?.spki).toEqual(chain.leaf.spki);
    expect(certificate?.notBefore.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(certificate?.notAfter.toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(certificate?.subjectDn).toBe("CN=sns-signing.us-east-1.amazonaws.com");
    expect(certificate?.issuerDn).toBe("C=US,O=Amazon,CN=Amazon RSA 2048 M01");
    expect(certificate?.publicKeyAlgorithmOid).toBe(OID_RSA_ENCRYPTION);
    expect(certificate?.signatureAlgorithmOid).toBe(OID_SHA256_WITH_RSA);
  });

  it("reads the extensions a chain validation needs", async () => {
    const chain = await buildTestCertificateChain({
      caIssuerUrls: ["https://crt.test.amazontrust.com/r2m01.cer"],
    });
    const certificate = parseX509Certificate(chain.leaf.der);

    expect(certificate?.isCa).toBe(false);
    expect(certificate?.keyUsageBits).toEqual([0, 1]);
    expect(certificate?.subjectAltNames).toEqual([
      "sns-signing.us-east-1.amazonaws.com",
      "sns.us-east-1.amazonaws.com",
    ]);
    expect(certificate?.caIssuerUrls).toEqual(["https://crt.test.amazontrust.com/r2m01.cer"]);
  });

  it("marks a certificate authority as a CA", async () => {
    const chain = await buildTestCertificateChain();
    const certificate = parseX509Certificate(chain.intermediate.der);

    expect(certificate?.isCa).toBe(true);
    expect(certificate?.keyUsageBits).toEqual([5, 6]);
  });

  it("exposes the signed bytes and the signature", async () => {
    const chain = await buildTestCertificateChain();
    const certificate = parseX509Certificate(chain.leaf.der);

    expect(certificate?.tbs.length).toBeGreaterThan(0);
    expect(certificate?.signature.length).toBe(256);
  });

  it("returns null for a value that is not a certificate", () => {
    expect(parseX509Certificate(new Uint8Array([0x02, 0x01, 0x01]))).toBeNull();
    expect(parseX509Certificate(new Uint8Array([0x30, 0x01, 0x00]))).toBeNull();
  });
});

describe("normalizeDistinguishedName", () => {
  it("ignores the case and the spacing of a name", () => {
    expect(normalizeDistinguishedName("C=US, O=Amazon, CN=Amazon RSA 2048 M01")).toBe(
      "C=US,O=AMAZON,CN=AMAZON RSA 2048 M01",
    );
  });
});

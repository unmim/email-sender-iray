import { describe, it, expect } from "vitest";
import { AMAZON_TRUST_STORE } from "@/lib/webhooks/amazon-trust-store";
import { certificatesFromBytes, validateCertificateChain } from "@/lib/webhooks/certificate-chain";
import { parseX509Certificate } from "@/lib/webhooks/x509";

/**
 * The signing certificate Amazon SNS served from
 * https://sns.af-south-1.amazonaws.com/SimpleNotificationService-5416b31fae4efe3bce5b30212490f0b5.pem
 * on 2026-11-16. It is kept as a snapshot so the chain validation is proven
 * against a production artifact and not only against synthetic fixtures.
 *
 * The certificate is valid from 2026-07-25 to 2027-02-07; the test always
 * checks it against an instant inside that window.
 */
const AWS_SNS_SIGNING_CERTIFICATE = `-----BEGIN CERTIFICATE-----
MIIGCDCCBPCgAwIBAgIQBm5jDJyoiuPSjPcdrTr3uTANBgkqhkiG9w0BAQsFADA8
MQswCQYDVQQGEwJVUzEPMA0GA1UEChMGQW1hem9uMRwwGgYDVQQDExNBbWF6b24g
UlNBIDIwNDggTTAxMB4XDTI2MDcyNTAwMDAwMFoXDTI3MDIwNzIzNTk1OVowLzEt
MCsGA1UEAxMkc25zLXNpZ25pbmcuYWYtc291dGgtMS5hbWF6b25hd3MuY29tMIIB
IjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAioOhRpquhIWM4t43I3egIUS/
bKM2pUX2kZMIdWOpovxui/c7ehK2cFVjA+vTQD+oBr7kd0ywmunqhmQzqn5j0RTn
t2COL6oaxE/2Bl0G3sGtylUcQTOBZ0JEzXoUrBwduYMKGPGya8In3Pkupueryv5q
wxRT+r5ZU+pQEwy+S7sZRmKogyXoAZGagN7YKQ2mQbeqMoK4FTUlsTyS0OFPXnrl
0Z9HQME594g3+QUa1t04coIcE5uYXjKTMPi2njg/3d36/YmAWzJ9acBdEwMnnWQ8
Tb19H12jF9Lf6rfz/7mPxfDO9PJ6iP0088W0jzRLNvQ1h/sH9eP7BL7B1qZ6hQID
AQABo4IDETCCAw0wHwYDVR0jBBgwFoAUgbgOY4qJEhjl+js7UJWf5uWQE4UwHQYD
VR0OBBYEFJi2Fcj2IHbfOsq5sFAT5VObf4nTME0GA1UdEQRGMESCJHNucy1zaWdu
aW5nLmFmLXNvdXRoLTEuYW1hem9uYXdzLmNvbYIcc25zLmFmLXNvdXRoLTEuYW1h
em9uYXdzLmNvbTATBgNVHSAEDDAKMAgGBmeBDAECATAOBgNVHQ8BAf8EBAMCBaAw
EwYDVR0lBAwwCgYIKwYBBQUHAwEwOwYDVR0fBDQwMjAwoC6gLIYqaHR0cDovL2Ny
bC5yMm0wMS5hbWF6b250cnVzdC5jb20vcjJtMDEuY3JsMHUGCCsGAQUFBwEBBGkw
ZzAtBggrBgEFBQcwAYYhaHR0cDovL29jc3AucjJtMDEuYW1hem9udHJ1c3QuY29t
MDYGCCsGAQUFBzAChipodHRwOi8vY3J0LnIybTAxLmFtYXpvbnRydXN0LmNvbS9y
Mm0wMS5jZXIwDAYDVR0TAQH/BAIwADCCAX4GCisGAQQB1nkCBAIEggFuBIIBagFo
AHcATGPcmOWcHauI9h6KPd6uj6tEozd7X5uUw/uhnPzBviYAAAGflu9CIwAABAMA
SDBGAiEAm4+PJHUEejy44fyBm4PMeaHYPJODtAeY0TdqdgMPexkCIQDV6akSypHA
eQn4ht/ovB1I8kJ8sFFT/8Z1LzP/l0PSngB1ANbVjanQF1Pzakqgx1dJAq/rx9ws
04zZ92TIDIkZHp8CAAABn5bvQi8AAAQDAEYwRAIgYG73HwhQPhaxm+BbuNm+29MI
cHwBnGa6rjYC1REmmGoCIESCtqZyN+S0mnEBUdO86b7LA4hQbsK47gbpqCLECWwj
AHYAHJ9oLOn68EVpUPgbloqH3dsyENhM5siy44JSSsTPWZ8AAAGflu9C4wAABAMA
RzBFAiEAi9r7Le1ik9lV3r3xcbhZLXiqdrG6qFpyjdI404mn+64CIEcoQ3wgyfYy
anyk4UzTGKGckDubyocGPvu7CA5EQ8zPMA0GCSqGSIb3DQEBCwUAA4IBAQASmTnH
mdMQ3cHYl0srOXnfZImbeXWwSq2XBjJA4SMdLZYAjYXX5KzWoINGrEA9sfFND7Rg
lEWGvWqHFI7Zv6CCbzbG5PAU0HoQcCyH64iE3ZGKZp/zZD3Nu9z/iQxzMgjwUR+y
fk9pltizfpK+rN6tvJGdIbZkqEw8iOsM986F+zHI4gGabJL0flz7K9t+PaHkVU1A
TauncP4x2xQw+pI9VoqnRc2AMN3uMJPS5AvEjmKyXktjVffa1Uhn3izXa+gzT2DN
Rn68HdkXGXzITsJK+P/sfDMM/kyGnIGXeH+rwGgQSNlH0QHbU6vzHJcbWiS+pj6f
/IUb2Kqqzw/xxQwK
-----END CERTIFICATE-----`;

const VALIDITY_INSTANT = new Date("2026-11-16T00:00:00.000Z").getTime();

function leafDer(): Uint8Array {
  const der = certificatesFromBytes(new TextEncoder().encode(AWS_SNS_SIGNING_CERTIFICATE))[0];
  if (!der) throw new Error("The captured certificate could not be decoded");
  return der;
}

describe("the captured Amazon SNS signing certificate", () => {
  it("is issued by the Amazon intermediate and names the SNS host", () => {
    const certificate = parseX509Certificate(leafDer());

    expect(certificate?.issuerDn).toBe("C=US,O=Amazon,CN=Amazon RSA 2048 M01");
    expect(certificate?.subjectDn).toBe("CN=sns-signing.af-south-1.amazonaws.com");
    expect(certificate?.signatureAlgorithmOid).toBe("1.2.840.113549.1.1.11");
    expect(certificate?.isCa).toBe(false);
    expect(certificate?.subjectAltNames).toContain("sns.af-south-1.amazonaws.com");
  });

  it("chains to the pinned Amazon root certificate", async () => {
    await expect(
      validateCertificateChain(leafDer(), {
        now: VALIDITY_INSTANT,
        expectedHosts: ["sns.af-south-1.amazonaws.com", "sns-signing.af-south-1.amazonaws.com"],
        trustStore: AMAZON_TRUST_STORE,
      }),
    ).resolves.toBe(true);
  });

  it("is rejected for a host it was not issued for", async () => {
    await expect(
      validateCertificateChain(leafDer(), {
        now: VALIDITY_INSTANT,
        expectedHosts: ["sns.us-east-1.amazonaws.com"],
        trustStore: AMAZON_TRUST_STORE,
      }),
    ).resolves.toBe(false);
  });
});

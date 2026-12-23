import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import {
  buildSnsSigningString,
  clearSnsCertificateCache,
  parseSnsTopicArn,
  signingCertificateHosts,
  verifySnsEnvelope,
  type SnsEnvelope,
} from "@/lib/webhooks/sns";
import { buildTestCertificateChain, type TestCertificateChain } from "./certificate-fixtures";

const TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:ses-events";
const CERT_URL = "https://sns.us-east-1.amazonaws.com/SimpleNotificationService-test.pem";
const AIA_URL = "https://crt.test.amazontrust.com/r2m01.cer";
const NOW = new Date("2026-06-01T00:00:00.000Z").getTime();

let chain: TestCertificateChain;
let fetchMock: ReturnType<typeof vi.fn>;

async function createEnvelope(overrides: Partial<SnsEnvelope> = {}): Promise<SnsEnvelope> {
  const envelope: SnsEnvelope = {
    Type: "Notification",
    MessageId: "22b80b92-fdea-4c2c-8f9d-bdfb0c7bf324",
    TopicArn: TOPIC_ARN,
    Message: '{"eventType":"Delivery"}',
    Timestamp: "2026-06-01T00:00:00.000Z",
    SignatureVersion: "2",
    SigningCertURL: CERT_URL,
    ...overrides,
  };

  const canonical = buildSnsSigningString(envelope) ?? "";
  const signature = await crypto.subtle.sign(
    { name: "RSASSA-PKCS1-v1_5" },
    chain.leaf.keyPair.privateKey,
    new TextEncoder().encode(canonical),
  );

  let binary = "";
  for (const byte of new Uint8Array(signature)) binary += String.fromCharCode(byte);

  return { ...envelope, Signature: btoa(binary) };
}

beforeAll(async () => {
  chain = await buildTestCertificateChain({ caIssuerUrls: [AIA_URL] });
});

beforeEach(() => {
  clearSnsCertificateCache();
  fetchMock = vi.fn(async (url: string) => {
    if (url === CERT_URL) return new Response(chain.leaf.pem, { status: 200 });
    if (url === AIA_URL) return new Response(chain.intermediate.pem, { status: 200 });
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("parseSnsTopicArn", () => {
  it("splits a topic ARN into its parts", () => {
    expect(parseSnsTopicArn(TOPIC_ARN)).toEqual({
      partition: "aws",
      region: "us-east-1",
      accountId: "123456789012",
      topicName: "ses-events",
    });
  });

  it("rejects a value that is not a topic ARN", () => {
    expect(parseSnsTopicArn("arn:aws:sqs:us-east-1:123456789012:queue")).toBeNull();
    expect(parseSnsTopicArn("arn:aws:sns:us-east-1:not-an-account:topic")).toBeNull();
    expect(parseSnsTopicArn("")).toBeNull();
  });
});

describe("signingCertificateHosts", () => {
  it("derives the SNS host of the topic region", () => {
    const topic = parseSnsTopicArn(TOPIC_ARN);
    expect(topic).not.toBeNull();

    expect(signingCertificateHosts(topic!)).toEqual([
      "sns.us-east-1.amazonaws.com",
      "sns-signing.us-east-1.amazonaws.com",
    ]);
  });

  it("uses the China suffix for the aws-cn partition", () => {
    const topic = parseSnsTopicArn("arn:aws-cn:sns:cn-north-1:123456789012:ses-events");
    expect(topic).not.toBeNull();

    expect(signingCertificateHosts(topic!)).toEqual([
      "sns.cn-north-1.amazonaws.com.cn",
      "sns-signing.cn-north-1.amazonaws.com.cn",
    ]);
  });
});

describe("buildSnsSigningString", () => {
  it("renders the selected keys in bytewise order", () => {
    const canonical = buildSnsSigningString({
      Type: "Notification",
      MessageId: "id-1",
      TopicArn: TOPIC_ARN,
      Message: "hello",
      Timestamp: "2026-06-01T00:00:00.000Z",
    });

    expect(canonical).toBe(
      `Message\nhello\nMessageId\nid-1\nTimestamp\n2026-06-01T00:00:00.000Z\nTopicArn\n${TOPIC_ARN}\nType\nNotification\n`,
    );
  });

  it("includes the subject when the envelope carries one", () => {
    const canonical = buildSnsSigningString({
      Type: "Notification",
      MessageId: "id-1",
      TopicArn: TOPIC_ARN,
      Message: "hello",
      Timestamp: "2026-06-01T00:00:00.000Z",
      Subject: "subject",
    });

    expect(canonical).toContain("Subject\nsubject\n");
  });

  it("returns null for an unknown envelope type", () => {
    expect(
      buildSnsSigningString({
        Type: "Something",
        MessageId: "id-1",
        TopicArn: TOPIC_ARN,
        Message: "hello",
        Timestamp: "2026-06-01T00:00:00.000Z",
      }),
    ).toBeNull();
  });
});

describe("verifySnsEnvelope", () => {
  it("accepts a correctly signed notification", async () => {
    const envelope = await createEnvelope();

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(true);
  });

  it("rejects a tampered message body", async () => {
    const envelope = await createEnvelope();

    await expect(
      verifySnsEnvelope(
        { ...envelope, Message: '{"eventType":"Bounce"}' },
        { now: NOW, trustStore: chain.trustStore },
      ),
    ).resolves.toBe(false);
  });

  it("rejects a signature that was not produced by the signing certificate", async () => {
    const envelope = await createEnvelope();
    const other = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );
    const canonical = buildSnsSigningString(envelope) ?? "";
    const forged = await crypto.subtle.sign(
      { name: "RSASSA-PKCS1-v1_5" },
      other.privateKey,
      new TextEncoder().encode(canonical),
    );
    let binary = "";
    for (const byte of new Uint8Array(forged)) binary += String.fromCharCode(byte);

    await expect(
      verifySnsEnvelope(
        { ...envelope, Signature: btoa(binary) },
        { now: NOW, trustStore: chain.trustStore },
      ),
    ).resolves.toBe(false);
  });

  it("rejects a signing certificate URL outside Amazon SNS", async () => {
    const envelope = await createEnvelope({
      SigningCertURL: "https://attacker.example.com/cert.pem",
    });

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a signing certificate URL on a look-alike S3 host", async () => {
    const envelope = await createEnvelope({
      SigningCertURL: "https://sns.s3-us-west-2.amazonaws.com/SimpleNotificationService-x.pem",
    });

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a signing certificate URL from another region", async () => {
    const envelope = await createEnvelope({
      SigningCertURL: "https://sns.us-west-2.amazonaws.com/SimpleNotificationService-x.pem",
    });

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a signing certificate URL that is not served over HTTPS", async () => {
    const envelope = await createEnvelope({
      SigningCertURL: "http://sns.us-east-1.amazonaws.com/SimpleNotificationService-x.pem",
    });

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an envelope without a signature", async () => {
    const envelope = await createEnvelope();

    await expect(
      verifySnsEnvelope(
        { ...envelope, Signature: undefined },
        { now: NOW, trustStore: chain.trustStore },
      ),
    ).resolves.toBe(false);
  });

  it("rejects an unsupported signature version before downloading the certificate", async () => {
    const envelope = await createEnvelope({ SignatureVersion: "3" });

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a topic ARN that is not an SNS ARN", async () => {
    const envelope = await createEnvelope({ TopicArn: "arn:aws:sqs:us-east-1:123456789012:queue" });

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a notification whose timestamp is older than the replay window", async () => {
    const stale = new Date("2026-05-30T00:00:00.000Z").toISOString();
    const envelope = await createEnvelope({ Timestamp: stale });

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a notification whose timestamp is in the future", async () => {
    const future = new Date("2026-06-01T01:00:00.000Z").toISOString();
    const envelope = await createEnvelope({ Timestamp: future });

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a malformed envelope", async () => {
    const envelope = await createEnvelope({ Message: "" });

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
  });

  it("rejects a signing certificate that is not signed by a trusted root", async () => {
    const otherChain = await buildTestCertificateChain();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(otherChain.leaf.pem, { status: 200 })),
    );

    const envelope = await createEnvelope();

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
  });

  it("rejects a signing certificate issued by an organization that only looks like Amazon", async () => {
    const forgedChain = await buildTestCertificateChain({
      intermediateSubjectDn: "C=US,O=Notamazon,CN=Amazon RSA 2048 M01",
      leafIssuerDn: "C=US,O=Notamazon,CN=Amazon RSA 2048 M01",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(forgedChain.leaf.pem, { status: 200 })),
    );

    const envelope = await createEnvelope();

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
  });

  it("rejects a signing certificate that is outside its validity window", async () => {
    const expiredChain = await buildTestCertificateChain({
      notBefore: new Date("2020-01-01T00:00:00.000Z"),
      notAfter: new Date("2021-01-01T00:00:00.000Z"),
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(expiredChain.leaf.pem, { status: 200 })),
    );

    const envelope = await createEnvelope();

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
  });

  it("rejects a signing certificate that does not carry the expected host", async () => {
    const otherHostChain = await buildTestCertificateChain({
      subjectAltNames: ["sns.eu-west-1.amazonaws.com"],
      leafSubjectDn: "CN=sns-signing.eu-west-1.amazonaws.com",
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(otherHostChain.leaf.pem, { status: 200 })),
    );

    const envelope = await createEnvelope();

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
  });

  it("rejects a notification when the signing certificate cannot be downloaded", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("not found", { status: 404 })),
    );
    const envelope = await createEnvelope();

    await expect(
      verifySnsEnvelope(envelope, { now: NOW, trustStore: chain.trustStore }),
    ).resolves.toBe(false);
  });

  it("rejects a notification when the issuer certificate cannot be downloaded", async () => {
    const isolatedChain = await buildTestCertificateChain({ caIssuerUrls: [AIA_URL] });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url === CERT_URL
          ? new Response(isolatedChain.leaf.pem, { status: 200 })
          : new Response("not found", { status: 404 }),
      ),
    );

    const envelope = await createEnvelope();

    await expect(
      verifySnsEnvelope(envelope, {
        now: NOW,
        trustStore: { anchors: isolatedChain.trustStore.anchors, issuerPems: [] },
      }),
    ).resolves.toBe(false);
  });
});

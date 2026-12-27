import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { env } from "cloudflare:workers";

vi.mock("@/lib/services/paddle", () => ({
  recordPaddleEventInternal: vi.fn(),
  markPaddleEventInternal: vi.fn(),
  setPaddleEventOrganization: vi.fn(),
}));

vi.mock("@/lib/paddle/events", () => ({
  processPaddleEvent: vi.fn(),
}));

import { POST } from "@/app/api/webhooks/paddle/route";
import {
  recordPaddleEventInternal,
  markPaddleEventInternal,
  setPaddleEventOrganization,
} from "@/lib/services/paddle";
import { processPaddleEvent } from "@/lib/paddle/events";
import { fakeWebhookSecret } from "../../../../helpers/fake-keys";

const mockedRecord = vi.mocked(recordPaddleEventInternal);
const mockedMark = vi.mocked(markPaddleEventInternal);
const mockedSetOrg = vi.mocked(setPaddleEventOrganization);
const mockedProcess = vi.mocked(processPaddleEvent);

const SECRET = fakeWebhookSecret("paddle");
const NOW = Date.now();

const EVENT = {
  event_id: "evt_001",
  event_type: "subscription.activated",
  occurred_at: "2026-09-01T12:00:00.000Z",
  data: { id: "sub_001", status: "active" },
};

const RECEIVED_ROW = {
  id: "row_001",
  paddleEventId: "evt_001",
  eventType: "subscription.activated",
  organizationId: null,
  occurredAt: "2026-09-01T12:00:00.000Z",
  rawPayload: "{}",
  status: "received",
  action: null,
  processingError: null,
  receivedAt: "2026-09-01T12:00:01.000Z",
  processedAt: null,
};

async function hmacHex(payload: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function buildSignedRequest(body: string, secret: string = SECRET): Promise<NextRequest> {
  const ts = Math.floor(NOW / 1000);
  const hex = await hmacHex(`${ts}:${body}`, secret);
  return new NextRequest("http://localhost:3000/api/webhooks/paddle", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "paddle-signature": `ts=${ts};h1=${hex}`,
    },
    body,
  });
}

describe("POST /api/webhooks/paddle", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    env.PADDLE_WEBHOOK_SECRET = SECRET;
    mockedRecord.mockResolvedValue({
      event: { ...RECEIVED_ROW },
      duplicate: false,
    });
    mockedMark.mockResolvedValue(undefined);
    mockedSetOrg.mockResolvedValue(undefined);
    mockedProcess.mockResolvedValue({
      organizationId: "org_001",
      action: "subscription-active",
    });
  });

  it("rejects an invalid signature with 401 and does not record", async () => {
    const body = JSON.stringify(EVENT);
    const request = await buildSignedRequest(body, fakeWebhookSecret("wrong"));

    const res = await POST(request);

    expect(res.status).toBe(401);
    expect(mockedRecord).not.toHaveBeenCalled();
    expect(mockedProcess).not.toHaveBeenCalled();
  });

  it("returns 500 when the webhook secret is not configured", async () => {
    env.PADDLE_WEBHOOK_SECRET = undefined;
    const request = await buildSignedRequest(JSON.stringify(EVENT));

    const res = await POST(request);

    expect(res.status).toBe(500);
    expect(mockedRecord).not.toHaveBeenCalled();
  });

  it("processes a new valid event and marks it processed", async () => {
    const body = JSON.stringify(EVENT);
    const request = await buildSignedRequest(body);

    const res = await POST(request);
    const json = (await res.json()) as { received?: boolean };

    expect(res.status).toBe(200);
    expect(json.received).toBe(true);

    expect(mockedRecord).toHaveBeenCalledWith({
      paddleEventId: "evt_001",
      eventType: "subscription.activated",
      occurredAt: "2026-09-01T12:00:00.000Z",
      rawPayload: body,
    });
    expect(mockedProcess).toHaveBeenCalledWith(EVENT);
    expect(mockedSetOrg).toHaveBeenCalledWith("row_001", "org_001");
    expect(mockedMark).toHaveBeenCalledWith("row_001", {
      status: "processed",
      action: "subscription-active",
    });
  });

  it("records the ordering outcome of an out-of-order event", async () => {
    mockedProcess.mockResolvedValue({
      organizationId: "org_001",
      action: "skipped-out-of-order",
    });
    const request = await buildSignedRequest(JSON.stringify(EVENT));

    const res = await POST(request);

    expect(res.status).toBe(200);
    expect(mockedMark).toHaveBeenCalledWith("row_001", {
      status: "processed",
      action: "skipped-out-of-order",
    });
  });

  it("does not acknowledge the event when the processed outcome cannot be stored", async () => {
    mockedMark.mockRejectedValue(new Error("d1 write failed"));
    const request = await buildSignedRequest(JSON.stringify(EVENT));

    const res = await POST(request);

    expect(res.status).toBe(500);
    expect(mockedMark).toHaveBeenCalledWith("row_001", {
      status: "failed",
      processingError: "d1 write failed",
    });
  });

  it("returns duplicate:true without reprocessing an already-processed event", async () => {
    mockedRecord.mockResolvedValue({
      event: { ...RECEIVED_ROW, status: "processed" },
      duplicate: true,
    });
    const request = await buildSignedRequest(JSON.stringify(EVENT));

    const res = await POST(request);
    const json = (await res.json()) as {
      received?: boolean;
      duplicate?: boolean;
    };

    expect(res.status).toBe(200);
    expect(json.received).toBe(true);
    expect(json.duplicate).toBe(true);
    expect(mockedProcess).not.toHaveBeenCalled();
    expect(mockedMark).not.toHaveBeenCalled();
  });

  it("retries a previously failed event", async () => {
    mockedRecord.mockResolvedValue({
      event: { ...RECEIVED_ROW, status: "failed" },
      duplicate: true,
    });
    const request = await buildSignedRequest(JSON.stringify(EVENT));

    const res = await POST(request);

    expect(res.status).toBe(200);
    expect(mockedProcess).toHaveBeenCalledTimes(1);
    expect(mockedMark).toHaveBeenCalledWith("row_001", {
      status: "processed",
      action: "subscription-active",
    });
  });

  it("marks the event failed and returns 500 when processing throws", async () => {
    mockedProcess.mockRejectedValue(new Error("db exploded"));
    const request = await buildSignedRequest(JSON.stringify(EVENT));

    const res = await POST(request);

    expect(res.status).toBe(500);
    expect(mockedMark).toHaveBeenCalledWith("row_001", {
      status: "failed",
      processingError: "db exploded",
    });
  });

  it("does not stamp the organization when none was resolved", async () => {
    mockedProcess.mockResolvedValue({
      organizationId: null,
      action: "ignored",
    });
    const request = await buildSignedRequest(JSON.stringify(EVENT));

    const res = await POST(request);

    expect(res.status).toBe(200);
    expect(mockedSetOrg).not.toHaveBeenCalled();
  });

  it("rejects a valid-signature request with invalid JSON", async () => {
    const request = await buildSignedRequest("not json at all");

    const res = await POST(request);

    expect(res.status).toBe(400);
    expect(mockedRecord).not.toHaveBeenCalled();
  });

  it("rejects an event missing event_id", async () => {
    const request = await buildSignedRequest(
      JSON.stringify({ event_type: "subscription.updated", data: {} }),
    );

    const res = await POST(request);

    expect(res.status).toBe(400);
    expect(mockedRecord).not.toHaveBeenCalled();
  });
});

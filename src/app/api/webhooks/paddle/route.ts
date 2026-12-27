/**
 * POST /api/webhooks/paddle
 *
 * Receives Paddle Billing webhook events (subscription lifecycle + payment
 * failures). All requests MUST carry a valid `Paddle-Signature` header
 * (HMAC-SHA256, verified via src/lib/paddle/signature.ts).
 *
 * Idempotency: events are inserted into `paddle_events` with a UNIQUE
 * constraint on paddle_event_id BEFORE processing. Duplicates that were
 * already processed return 200 immediately; duplicates that previously
 * FAILED processing are re-processed so Paddle's retries can succeed.
 *
 * Ordering: Paddle does not guarantee the delivery order of its webhooks.
 * The subscription row carries an ordering watermark, so an older event can
 * never overwrite a newer state — the event is recorded as
 * `skipped-out-of-order` instead.
 *
 * Acknowledgement: the 2xx is only sent after the event is durably recorded
 * as processed. A failure to write that outcome answers 5xx so Paddle
 * retries the delivery.
 *
 * Paddle webhook docs: https://developer.paddle.com
 */

import { NextRequest, NextResponse } from "next/server";
import { verifyPaddleSignature } from "@/lib/paddle/signature";
import { getPaddleWebhookSecret } from "@/lib/paddle/config";
import { processPaddleEvent } from "@/lib/paddle/events";
import type { PaddleEvent as PaddleWebhookEvent } from "@/lib/paddle/types";
import {
  markPaddleEventInternal,
  recordPaddleEventInternal,
  setPaddleEventOrganization,
} from "@/lib/services/paddle";
import { logError } from "@/lib/logging";

/**
 * Records the failed outcome of an event.
 *
 * The write must never throw: the caller answers 5xx so Paddle retries the
 * delivery, and a database that cannot store the failure marker must not
 * turn that answer into an unhandled error.
 */
async function markFailed(eventId: string, message: string): Promise<void> {
  try {
    await markPaddleEventInternal(eventId, { status: "failed", processingError: message });
  } catch (error) {
    logError("paddle.webhook.mark_failed_error", error);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const secret = getPaddleWebhookSecret();
  if (!secret) {
    logError("paddle.webhook.secret_missing", new Error("PADDLE_WEBHOOK_SECRET is not configured"));
    return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 });
  }

  const rawBody = await request.text();

  const isValid = await verifyPaddleSignature(
    rawBody,
    request.headers.get("paddle-signature"),
    secret,
  );
  if (!isValid) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let event: PaddleWebhookEvent;
  try {
    event = JSON.parse(rawBody) as PaddleWebhookEvent;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!event?.event_id || !event?.event_type) {
    return NextResponse.json({ error: "Missing event_id or event_type" }, { status: 400 });
  }

  const { event: recorded } = await recordPaddleEventInternal({
    paddleEventId: event.event_id,
    eventType: event.event_type,
    occurredAt: event.occurred_at ?? new Date().toISOString(),
    rawPayload: rawBody,
  });

  if (recorded.status === "processed") {
    return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    const result = await processPaddleEvent(event);

    if (result.organizationId && recorded.organizationId !== result.organizationId) {
      await setPaddleEventOrganization(recorded.id, result.organizationId);
    }

    await markPaddleEventInternal(recorded.id, {
      status: "processed",
      action: result.action,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown processing error";
    logError("paddle.webhook.processing_failed", error, { eventId: event.event_id });

    await markFailed(recorded.id, message);

    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}

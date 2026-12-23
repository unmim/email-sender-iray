/**
 * POST /api/v1/send
 *
 * Public API endpoint for sending emails via ESIray.
 *
 * Authentication: Bearer token (API key)
 *   Authorization: Bearer sk_live_xxxxxxxxxxxxxxxx
 *
 * Request body:
 * {
 *   "from": "sender@example.com",
 *   "to": ["recipient@example.com"],
 *   "subject": "Hello",
 *   "html": "<h1>Hello</h1>",
 *   "text": "Hello",
 *   "tag": "welcome",
 *   "reply_to": "support@example.com",
 *   "idempotency_key": "unique-key-123",
 *   "metadata": { "campaign": "onboarding" }
 * }
 *
 * Response (200):
 * {
 *   "id": "msg_xxx",
 *   "status": "delivered",
 *   "provider": "resend",
 *   "provider_message_id": "abc123",
 *   "cost_usd": "0.000400",
 *   "latency_ms": 245,
 *   "retry": false
 * }
 *
 * Response (200, idempotent retry with the same idempotency_key):
 * the stored outcome is replayed — the message is never processed twice.
 * {
 *   "id": "msg_xxx",
 *   "status": "delivered",
 *   "provider": "resend",
 *   "provider_message_id": "abc123",
 *   "cost_usd": "0.000400",
 *   "latency_ms": 245,
 *   "retry": true
 * }
 *
 * Response (409, idempotency_key reused with a different payload):
 * {
 *   "error": "This idempotency_key was already used with a different request payload. Use a new key.",
 *   "code": "IDEMPOTENCY_KEY_REUSED"
 * }
 *
 * Response (200, when all providers fail):
 * {
 *   "id": "msg_xxx",
 *   "status": "all_providers_failed",
 *   "provider": null,
 *   "provider_message_id": null,
 *   "cost_usd": null,
 *   "latency_ms": 712,
 *   "error": "All providers failed — resend (Resend Prod): application_error — HTTP 401: Unauthenticated",
 *   "failures": [
 *     {
 *       "provider": "resend",
 *       "provider_id": "ep_xxx",
 *       "provider_name": "Resend Prod",
 *       "error_code": "application_error",
 *       "error_message": "HTTP 401: Unauthenticated"
 *     }
 *   ]
 * }
 *
 * `cost_usd` is an ESTIMATE of the provider cost of the delivered email
 * (never a provider invoice, never what ESIray bills — ESIray charges the
 * monthly plan price only). It is `null` when no estimate is known.
 *
 * Response (200, when every connection reached a configured send limit):
 * the same shape with `"code": "provider_limit_reached"` and
 * `"error_code": "PROVIDER_LIMIT_REACHED"` in each failure entry.
 */

import { NextRequest, NextResponse } from "next/server";
import { processMessage, providerLimitExhaustionCode } from "@/lib/send-engine";
import { createOrGetEmailMessageInternal, fetchStoredSendOutcomeInternal } from "@/lib/services/db";
import { estimatedCostUsdOrNull } from "@/lib/provider-cost";
import { idempotencyPayloadMatches, type SendIdempotencyPayload } from "@/lib/api/idempotency";
import { parseSendRequest, SEND_REQUEST_FIELDS } from "@/lib/api/send-request";
import { authenticateApiRequest, apiErrorResponse, rateLimitResponse } from "@/lib/api/route";
import { parseJsonObject, rejectUnknownFields } from "@/lib/api/request";
import { DomainError } from "@/domain/errors";
import type { ProviderFailure } from "@/lib/send-engine";
import type { StoredSendOutcome } from "@/lib/services/db";

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    // 1. Verify API key and scope
    const verifiedKey = await authenticateApiRequest(request, ["send"]);

    const limited = await rateLimitResponse(verifiedKey);
    if (limited) return limited;

    // 2. Parse the body (the 1MB limit is enforced on the real byte size)
    const body = await parseSendBody(request);

    // 3. Reject unknown fields so a typo cannot silently drop a value
    rejectUnknownFields(body, SEND_REQUEST_FIELDS);

    // 4. Validate the request
    const input = parseSendRequest(body);

    // 5. Create the message (or replay the stored one when the idempotency
    // key already exists)
    const idempotencyPayload: SendIdempotencyPayload = {
      from: input.from,
      to: input.to,
      subject: input.subject,
      html: input.html,
      text: input.text,
      replyTo: input.replyTo,
      tag: input.tag,
      metadata: input.metadata,
    };

    const { message, retry } = await createOrGetEmailMessageInternal({
      organizationId: verifiedKey.organizationId,
      apiKeyId: verifiedKey.apiKeyId,
      idempotencyKey: input.idempotencyKey,
      fromAddress: input.from,
      toAddresses: input.to,
      subject: input.subject,
      tag: input.tag,
      htmlBody: input.html,
      textBody: input.text,
      replyToAddress: input.replyTo,
      metadata: input.metadata,
    });

    // 6. A reused idempotency key only replays the original outcome when the
    // request is the same request. A different payload under the same key is
    // a client bug: replaying the first outcome would report a success for an
    // email that was never sent.
    if (retry && !idempotencyPayloadMatches(idempotencyPayload, message)) {
      return NextResponse.json(
        {
          error:
            "This idempotency_key was already used with a different request payload. Use a new key.",
          code: "IDEMPOTENCY_KEY_REUSED",
        },
        { status: 409 },
      );
    }

    // 7. Process the message (send it). For an idempotent retry the stored
    // outcome is replayed instead — the message is never processed twice.
    const { responseBody } = retry
      ? await replayStoredOutcome(message.id)
      : await processFreshMessage(message.id);

    return NextResponse.json({ ...responseBody, retry });
  } catch (error: unknown) {
    return apiErrorResponse(error, "API /v1/send");
  }
}

/**
 * Reads the request body as a JSON object.
 *
 * The endpoint has always reported an oversized body as "Message body too
 * large (max 1MB)", so that message is kept even though the shared parser
 * uses the generic wording.
 */
async function parseSendBody(request: Request): Promise<Record<string, unknown>> {
  try {
    return await parseJsonObject(request);
  } catch (error) {
    if (error instanceof DomainError && error.code === "PAYLOAD_TOO_LARGE") {
      throw new DomainError("Message body too large (max 1MB)", "PAYLOAD_TOO_LARGE", 413);
    }
    throw error;
  }
}

/**
 * Runs the send engine for a freshly created message and builds the API
 * response body from the engine result.
 */
async function processFreshMessage(
  messageId: string,
): Promise<{ responseBody: Record<string, unknown>; wasProcessed: boolean }> {
  const result = await processMessage(messageId);

  const costUsd = estimatedCostUsdOrNull(result.costMicros);

  const responseBody: Record<string, unknown> = {
    id: messageId,
    status: result.status,
    provider: result.providerSlug,
    provider_message_id: result.providerMessageId,
    cost_usd: costUsd,
    latency_ms: result.latencyMs,
  };

  if (result.error !== null && result.error !== undefined) {
    responseBody.error = result.error;
  }

  if (result.errorCode !== undefined) {
    const publicCode = API_ERROR_CODES[result.errorCode];
    if (publicCode !== undefined) {
      responseBody.code = publicCode;
    }
  }

  if (result.failures !== undefined && result.failures.length > 0) {
    responseBody.failures = result.failures.map(toApiFailure);
  }

  if (result.skippedRecipients !== undefined && result.skippedRecipients.length > 0) {
    responseBody.skipped_recipients = result.skippedRecipients;
  }

  return { responseBody, wasProcessed: true };
}

/**
 * Public API error codes for engine failure codes that callers should branch
 * on. Codes without a mapping stay in the per-provider `failures` diagnostics.
 */
const API_ERROR_CODES: Readonly<Record<string, string>> = {
  PROVIDER_LIMIT_REACHED: "provider_limit_reached",
};

/**
 * Replays the stored delivery outcome for an idempotent retry, including the
 * original provider, provider message id, cost, latency and failure
 * diagnostics reconstructed from the stored send attempts.
 */
async function replayStoredOutcome(
  messageId: string,
): Promise<{ responseBody: Record<string, unknown>; wasProcessed: boolean }> {
  const stored = await fetchStoredSendOutcomeInternal(messageId);

  // The message row disappeared between the retry lookup and this read
  // (e.g. a retention purge) — nothing to replay, let the engine surface
  // the real state for this id.
  if (!stored) {
    return processFreshMessage(messageId);
  }

  return { responseBody: storedToResponseBody(messageId, stored), wasProcessed: false };
}

function storedToResponseBody(
  messageId: string,
  stored: StoredSendOutcome,
): Record<string, unknown> {
  const responseBody: Record<string, unknown> = {
    id: messageId,
    status: stored.status,
    provider: stored.providerSlug,
    provider_message_id: stored.providerMessageId,
    cost_usd: estimatedCostUsdOrNull(stored.costMicros),
    latency_ms: stored.latencyMs,
  };

  if (stored.error !== undefined) {
    responseBody.error = stored.error;
  }

  if (stored.failures.length > 0) {
    responseBody.failures = stored.failures.map(toApiFailure);
  }

  if (stored.skippedRecipients.length > 0) {
    responseBody.skipped_recipients = stored.skippedRecipients;
  }

  // The replay must carry the same top-level code the original response had:
  // the stored attempts are enough to rebuild it with the engine's own rule.
  const exhaustionCode = providerLimitExhaustionCode(stored.status, stored.failures);
  const publicCode = exhaustionCode === undefined ? undefined : API_ERROR_CODES[exhaustionCode];
  if (publicCode !== undefined) {
    responseBody.code = publicCode;
  }

  return responseBody;
}

function toApiFailure(failure: ProviderFailure): Record<string, unknown> {
  return {
    provider: failure.providerSlug,
    provider_id: failure.providerId,
    provider_name: failure.providerName,
    error_code: failure.errorCode,
    error_message: failure.errorMessage,
  };
}

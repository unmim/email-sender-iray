/**
 * Builds provider SendParams from a stored email message.
 *
 * Shared by the send engine (primary delivery) and the reconciliation
 * framework (Resend idempotent re-issue), so both paths always construct
 * byte-identical payloads — Resend validates idempotency keys against the
 * request payload and rejects replays whose payload does not match
 * (409 invalid_idempotent_request).
 *
 * `recipients` overrides the stored recipient list. The send engine passes
 * the deliverable subset (suppressed recipients are skipped); the
 * reconciliation re-issue passes the same subset so the replayed payload is
 * identical to the one the provider already saw.
 */

import { parseJson } from "@/lib/crypto";
import type { SendParams, EmailProviderWithHealth } from "@/lib/providers/types";
import type { EmailMessage } from "@/lib/db/schema";

export function buildSendParams(
  message: EmailMessage,
  provider: EmailProviderWithHealth,
  recipients?: string[],
): SendParams {
  const toAddresses = recipients ?? parseJson(message.toAddresses, []);

  return {
    from: message.fromAddress,
    to: toAddresses,
    subject: message.subject ?? "",
    htmlBody: message.htmlBody ?? undefined,
    textBody: message.textBody ?? undefined,
    replyTo: message.replyToAddress ?? undefined,
    idempotencyKey: message.id,
  };
}

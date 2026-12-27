/**
 * Resend single-email status probe.
 *
 * Resend documents `GET /emails/:id` (Retrieve Sent Email) whose response
 * carries `last_event`. Used by the reconciliation framework to resolve the
 * outcome of an attempt whose webhook evidence never arrived — only when a
 * providerMessageId was stored for the attempt.
 */

const PROBE_TIMEOUT_MS = 10_000;

export type ResendEmailOutcome = "delivered" | "bounced" | "complained" | "unresolved";

export interface ResendEmailProbe {
  outcome: ResendEmailOutcome;
  lastEvent: string | null;
}

/**
 * Maps a documented `last_event` value to an outcome. Events implying
 * delivery (delivered / opened / clicked) resolve the send as delivered;
 * bounced and complained are definitive negative/anti-abuse evidence.
 * Anything else — including missing events and API errors — stays
 * unresolved (the operator decision is preserved).
 */
export function mapResendLastEvent(lastEvent: string | unknown): ResendEmailOutcome {
  switch (lastEvent) {
    case "delivered":
    case "opened":
    case "clicked":
      return "delivered";
    case "bounced":
      return "bounced";
    case "complained":
      return "complained";
    default:
      return "unresolved";
  }
}

export async function probeResendEmailStatus(
  providerMessageId: string,
  apiKey: string,
): Promise<ResendEmailProbe | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);

  try {
    const response = await fetch(`https://api.resend.com/emails/${providerMessageId}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        "User-Agent": "ESIray/1.0",
      },
      signal: controller.signal,
    });
    if (!response.ok) return null;

    const body = (await response.json()) as { last_event?: unknown };
    const lastEvent = typeof body.last_event === "string" ? body.last_event : null;
    return { outcome: mapResendLastEvent(lastEvent), lastEvent };
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

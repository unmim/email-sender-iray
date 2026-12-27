import { NextRequest, NextResponse } from "next/server";
import { getAdapter } from "@/lib/providers";
import type { ProviderAdapter, NormalizedWebhookEvent } from "@/lib/providers/types";
import { decryptCredentials } from "@/lib/provider-credentials";
import {
  applyProviderMessageOutcomeInternal,
  createProviderEventInternal,
  createSuppressionInternal,
  incrementUsageInternal,
  markProviderEventFanoutSentInternal,
  markProviderEventStateAppliedInternal,
  resolvePendingMessageDeliveryInternal,
} from "@/lib/services/db";
import { getDb } from "@/lib/db/db";
import { emailMessages, emailProviders, providerCatalog, sendAttempts } from "@/lib/db/schema";
import { and, eq, inArray } from "drizzle-orm";
import { chunk, chunkForQuery } from "@/lib/db/query-chunk";
import { readDeliveryMetadata } from "@/lib/message-metadata";
import { buildOutboundPayload, publishEmailEvent } from "@/lib/webhooks/fan-out";
import { logError, logWarn } from "@/lib/logging";

interface WebhookRouteContext {
  params: Promise<{ slug: string; connectionId: string }>;
}

interface MatchedEvent {
  event: NormalizedWebhookEvent;
  attempt: { emailMessageId: string; id: string };
  organizationId: string | null;
}

interface EventMatchResult {
  /** The events that were tied to a send attempt of this connection. */
  matched: MatchedEvent[];
  /**
   * How many events of each type could **not** be tied to a send attempt.
   *
   * A provider reports events ESIray cannot always correlate: an event for a
   * send that was never recorded, a message whose attempt was removed by the
   * retention purge, or an event that arrived on a connection that did not
   * make the send. Such an event must never change a message state — it
   * cannot be attributed to one — but it must not vanish either, so the
   * receiver counts it and reports it.
   */
  uncorrelatedByType: Map<string, number>;
}

/**
 * The uncorrelated event types whose loss is worth reporting.
 *
 * An `opened` or `clicked` event for a message ESIray no longer knows is
 * routine: the retention purge removes expired messages (and their send
 * attempts) while the provider keeps reporting engagement for months. The
 * other types describe a delivery outcome — losing one means a message was
 * delivered, bounced or complained about without ESIray knowing, which is
 * worth an operator's attention.
 */
const REPORTABLE_UNCORRELATED_TYPES = new Set([
  "delivered",
  "bounced",
  "complained",
  "unsubscribed",
]);

/**
 * Maximum number of correlation ids per lookup query.
 *
 * D1 accepts at most 100 bound parameters per query, and each lookup binds
 * one parameter per id plus the connection id. A provider can post a large
 * batch (SendGrid and Postmark post one record per recipient), so the ids
 * are looked up in chunks that stay well below the limit.
 */
const PARALLEL_CHUNK_SIZE = 10;

class FanOutUnavailableError extends Error {}

/**
 * The identifiers a provider event may be recorded under.
 *
 * Providers do not always echo the exact id the send API returned: Mailgun
 * reports the RFC message id without the angle brackets the send API adds,
 * and SendGrid reports both its own id and the originating SMTP id.
 */
function messageIdCandidates(event: NormalizedWebhookEvent): string[] {
  const ids = [event.providerMessageId, ...(event.providerMessageIds ?? [])].filter(
    (id): id is string => typeof id === "string" && id.length > 0,
  );

  const candidates = new Set<string>();
  for (const id of ids) {
    candidates.add(id);
    if (id.startsWith("<") && id.endsWith(">")) {
      candidates.add(id.slice(1, -1));
    } else {
      candidates.add(`<${id}>`);
    }
  }
  return [...candidates];
}

/**
 * Whether the body is a JSON document. Providers that post a form-encoded
 * body (Mandrill) are excluded so their payload is never parsed as JSON.
 */
function isJsonBody(rawBody: string, contentType: string | null): boolean {
  if (contentType?.toLowerCase().includes("application/json")) return true;
  const trimmed = rawBody.trimStart();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

async function extractEvents(
  adapter: ProviderAdapter,
  rawBody: string,
  headers: Headers,
): Promise<NormalizedWebhookEvent[]> {
  if (adapter.normalizeWebhookEvents) {
    return adapter.normalizeWebhookEvents(rawBody, headers);
  }
  if (!adapter.normalizeWebhookEvent) return [];

  try {
    const payload = JSON.parse(rawBody) as Record<string, unknown>;
    const event = adapter.normalizeWebhookEvent(payload);
    return event ? [event] : [];
  } catch {
    return [];
  }
}

/**
 * Matches the events of a batch against the send attempts of the connection
 * with one lookup per chunk instead of one query per event.
 *
 * The events that match nothing are counted per type instead of being
 * dropped silently, so the receiver can report them (see `EventMatchResult`).
 */
async function matchEvents(
  events: NormalizedWebhookEvent[],
  connectionId: string,
): Promise<EventMatchResult> {
  const uncorrelatedByType = new Map<string, number>();

  if (events.length === 0) return { matched: [], uncorrelatedByType };

  const db = getDb();
  const candidatesByEvent = events.map(messageIdCandidates);
  const allCandidates = [...new Set(candidatesByEvent.flat())];

  const attempts: Array<{
    emailMessageId: string;
    id: string;
    providerMessageId: string | null;
  }> = [];

  for (const group of chunkForQuery(allCandidates, 1)) {
    const rows = await db
      .select({
        emailMessageId: sendAttempts.emailMessageId,
        id: sendAttempts.id,
        providerMessageId: sendAttempts.providerMessageId,
      })
      .from(sendAttempts)
      .where(
        and(
          inArray(sendAttempts.providerMessageId, group),
          eq(sendAttempts.emailProviderId, connectionId),
        ),
      );
    attempts.push(...rows);
  }

  const attemptByMessageId = new Map(
    attempts
      .filter(
        (attempt): attempt is typeof attempt & { providerMessageId: string } =>
          typeof attempt.providerMessageId === "string",
      )
      .map((attempt) => [attempt.providerMessageId, attempt]),
  );
  const pairs: Array<{ event: NormalizedWebhookEvent; attempt: MatchedEvent["attempt"] }> = [];

  events.forEach((event, index) => {
    let correlated = false;
    for (const candidate of candidatesByEvent[index] ?? []) {
      const attempt = attemptByMessageId.get(candidate);
      if (attempt) {
        pairs.push({ event, attempt });
        correlated = true;
        return;
      }
    }
    if (!correlated) {
      uncorrelatedByType.set(event.eventType, (uncorrelatedByType.get(event.eventType) ?? 0) + 1);
    }
  });

  if (pairs.length === 0) return { matched: [], uncorrelatedByType };

  const messageIds = [...new Set(pairs.map((pair) => pair.attempt.emailMessageId))];
  const messages: Array<{ id: string; organizationId: string }> = [];

  for (const group of chunkForQuery(messageIds)) {
    const rows = await db
      .select({ id: emailMessages.id, organizationId: emailMessages.organizationId })
      .from(emailMessages)
      .where(inArray(emailMessages.id, group));
    messages.push(...rows);
  }

  const organizationByMessageId = new Map(
    messages.map((message) => [message.id, message.organizationId]),
  );

  return {
    matched: pairs.map((pair) => ({
      event: pair.event,
      attempt: pair.attempt,
      organizationId: organizationByMessageId.get(pair.attempt.emailMessageId) ?? null,
    })),
    uncorrelatedByType,
  };
}

/**
 * Reports provider events that could not be attributed to a send.
 *
 * The signal is deliberately minimal: the provider slug, the event types and
 * their counts. It carries no recipient, no message id, no payload and no
 * organization — an uncorrelated event cannot be attributed to a tenant
 * anyway, and the receiver must not turn a provider report into personal
 * data. The line goes to the Worker log (`wrangler tail`), which is the
 * existing observability surface; no new table, queue or service is involved.
 *
 * The count is the point: a provider that suddenly reports delivery outcomes
 * ESIray cannot correlate is a signal that something is wrong with the
 * connection (a wrong provider message id, a purged message, a send made
 * through a different provider).
 */
function reportUncorrelatedEvents(slug: string, uncorrelatedByType: Map<string, number>): void {
  const reportable = [...uncorrelatedByType.entries()].filter(([eventType]) =>
    REPORTABLE_UNCORRELATED_TYPES.has(eventType),
  );
  if (reportable.length === 0) return;

  const total = reportable.reduce((sum, [, count]) => sum + count, 0);
  const summary = reportable.map(([eventType, count]) => `${eventType} x${count}`).join(", ");

  console.warn(
    `[webhook] ${slug} reported ${total} event(s) that could not be correlated to a send attempt (${summary}) — no message state was changed`,
  );
}

/**
 * Asks the adapter for the provider failure events ESIray does not model.
 *
 * The adapter knows its provider's event types; the receiver does not. A
 * provider can report a failure that is not tied to a message (Resend's
 * `email.failed`), and ESIray has no terminal-failure mapping for it — the
 * event is acknowledged and nothing else happens. Collecting the type here
 * keeps that outcome visible without recording it.
 */
async function collectUnmodeledFailures(
  adapter: ProviderAdapter,
  rawBody: string,
  headers: Headers,
): Promise<string[]> {
  if (!adapter.detectUnmodeledFailures) return [];
  try {
    return adapter.detectUnmodeledFailures(rawBody, headers);
  } catch {
    return [];
  }
}

/**
 * Reports provider failure events that ESIray does not act on.
 *
 * Like the uncorrelated-event report, the line carries only the provider slug
 * and the event type names — no payload, no recipient, no message id and no
 * organization.
 */
function reportUnmodeledFailures(slug: string, failureTypes: string[]): void {
  if (failureTypes.length === 0) return;

  const counts = new Map<string, number>();
  for (const type of failureTypes) {
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const summary = [...counts.entries()].map(([type, count]) => `${type} x${count}`).join(", ");

  console.warn(
    `[webhook] ${slug} reported ${failureTypes.length} provider failure event(s) that ESIray does not act on (${summary}) — no message state was changed`,
  );
}

/**
 * Applies the delivery outcome of a provider event to the message.
 *
 * A message whose outcome was unknown ("pending_reconciliation") was never
 * counted towards usage — the engine only counts a delivery it confirmed
 * itself. The provider webhook is that confirmation, so the stored cost of
 * the send is counted here. The conditional update is the atomic claim: a
 * message the engine already confirmed, a retried webhook and a concurrent
 * one all find the message resolved and cannot count the same email twice.
 *
 * A message that already failed stays failed: a late "delivered" event for
 * another recipient of the same message must not revive it.
 */
async function applyDeliveryOutcome(
  event: NormalizedWebhookEvent,
  attempt: MatchedEvent["attempt"],
): Promise<void> {
  const completedAt = new Date().toISOString();

  if (event.eventType === "delivered") {
    const claimed = await resolvePendingMessageDeliveryInternal(
      attempt.emailMessageId,
      "delivered",
      completedAt,
    );

    if (claimed) {
      if (!claimed.isTest) {
        // The plan's included volume is counted per recipient, so the
        // delivery books one unit for every recipient the message was
        // addressed to.
        const recipientCount = readDeliveryMetadata(claimed.metadata).recipientCount ?? 1;
        await incrementUsageInternal(
          claimed.organizationId,
          claimed.totalCostMicros ?? "0",
          recipientCount,
        );
      }
      return;
    }

    // The message was already resolved — by the engine itself or by an
    // earlier webhook — so the usage was counted there. Only the recorded
    // status is kept in step with the provider's event.
    await applyProviderMessageOutcomeInternal(attempt.emailMessageId, "delivered", completedAt);
    return;
  }

  await applyProviderMessageOutcomeInternal(
    attempt.emailMessageId,
    event.eventType === "complained" ? "failed" : "bounced",
    completedAt,
  );
}

/**
 * Processes one matched provider event.
 *
 * The insert of the event row is the **atomic claim**: the dedupe key is
 * UNIQUE, so a replayed delivery finds the stored row instead of recording
 * the event again. A delivery that arrives after the event was fully
 * processed changes nothing — no second suppression, no second usage
 * booking, no second fan-out.
 *
 * A delivery that arrives while the first one is still running (or after a
 * step failed) resumes the unfinished steps: the state transitions are
 * idempotent (the usage booking is a conditional claim, the suppression is
 * an insert-on-conflict), so re-running them cannot double count.
 */
async function processEvent(
  matched: MatchedEvent,
  adapter: ProviderAdapter,
  slug: string,
): Promise<void> {
  const { event, attempt, organizationId } = matched;

  const claim = await createProviderEventInternal({
    emailMessageId: attempt.emailMessageId,
    sendAttemptId: attempt.id,
    eventType: event.eventType,
    occurredAt: event.occurredAt,
    rawPayload: JSON.stringify(event.rawPayload),
    recipient: event.recipient,
    providerEventId: event.providerEventId,
  });

  const stateApplied = claim.event.stateAppliedAt !== null;
  const fanoutSent = claim.event.fanoutSentAt !== null;

  if (stateApplied && fanoutSent) {
    return;
  }

  if (!stateApplied) {
    if (
      (event.eventType === "bounced" || event.eventType === "complained") &&
      event.recipient &&
      organizationId
    ) {
      await createSuppressionInternal({
        organizationId,
        emailAddress: event.recipient,
        reason: event.eventType,
        sourceEventId: attempt.id,
        note: `Auto-suppressed from ${adapter.displayName} ${event.eventType}`,
      });
    }

    if (
      event.eventType === "delivered" ||
      event.eventType === "bounced" ||
      event.eventType === "complained"
    ) {
      await applyDeliveryOutcome(event, attempt);
    }

    await markProviderEventStateAppliedInternal(claim.event.id);
  }

  if (!fanoutSent) {
    if (!organizationId) {
      await markProviderEventFanoutSentInternal(claim.event.id);
      return;
    }

    const outbound = await buildOutboundPayload({
      eventType: event.eventType,
      occurredAt: event.occurredAt,
      organizationId,
      emailMessageId: attempt.emailMessageId,
      sendAttemptId: attempt.id,
      provider: slug,
      providerMessageId: event.providerMessageId,
      recipient: event.recipient,
    });

    const fannedOut = await publishEmailEvent(outbound);
    if (!fannedOut) {
      throw new FanOutUnavailableError("outbound fan-out unavailable");
    }

    await markProviderEventFanoutSentInternal(claim.event.id);
  }
}

export async function POST(
  request: NextRequest,
  context: WebhookRouteContext,
): Promise<NextResponse> {
  const { slug, connectionId } = await context.params;
  const requestId = crypto.randomUUID();

  try {
    const adapter = getAdapter(slug);
    if (!adapter) {
      return NextResponse.json({ error: "Unknown provider" }, { status: 404 });
    }
    if (
      !adapter.verifyWebhook ||
      (!adapter.normalizeWebhookEvent && !adapter.normalizeWebhookEvents)
    ) {
      return NextResponse.json(
        { error: "Webhook receiver not available for this provider" },
        { status: 501 },
      );
    }

    const db = getDb();
    const [connection] = await db
      .select({
        id: emailProviders.id,
        encryptedWebhookSecret: emailProviders.encryptedWebhookSecret,
        catalogSlug: providerCatalog.slug,
      })
      .from(emailProviders)
      .innerJoin(providerCatalog, eq(emailProviders.providerId, providerCatalog.id))
      .where(eq(emailProviders.id, connectionId))
      .limit(1);

    if (!connection || connection.catalogSlug !== slug) {
      return NextResponse.json({ error: "Webhook connection not found" }, { status: 404 });
    }
    if (!connection.encryptedWebhookSecret) {
      return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 });
    }

    const credentials = await decryptCredentials(connection.encryptedWebhookSecret);
    const secret = credentials.secret;
    if (!secret) {
      return NextResponse.json({ error: "Webhook secret not configured" }, { status: 500 });
    }

    const rawBody = await request.text();
    if (isJsonBody(rawBody, request.headers.get("content-type"))) {
      try {
        JSON.parse(rawBody) as unknown;
      } catch {
        return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
      }
    }

    const isValid = await adapter.verifyWebhook(rawBody, request.headers, secret, {
      url: request.url,
    });
    if (!isValid) {
      return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    }

    const events = await extractEvents(adapter, rawBody, request.headers);
    reportUnmodeledFailures(
      slug,
      await collectUnmodeledFailures(adapter, rawBody, request.headers),
    );
    if (events.length === 0) {
      return NextResponse.json({ received: true });
    }

    const { matched, uncorrelatedByType } = await matchEvents(events, connection.id);
    reportUncorrelatedEvents(slug, uncorrelatedByType);

    for (const group of chunk(matched, PARALLEL_CHUNK_SIZE)) {
      await Promise.all(group.map((entry) => processEvent(entry, adapter, slug)));
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    if (error instanceof FanOutUnavailableError) {
      logWarn("webhook.fanout_unavailable", { provider: slug, connectionId, requestId });
      return NextResponse.json({ error: "Event stored but fan-out unavailable" }, { status: 500 });
    }
    logError("webhook.unhandled_error", error, { provider: slug, connectionId, requestId });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

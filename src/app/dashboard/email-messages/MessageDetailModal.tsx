"use client";

import { useEffect, useState } from "react";
import { Badge, Modal, Spinner, Table, Alert } from "@/components/ui";
import { listSendAttempts, listProviderEvents } from "@/actions";
import {
  formatCostMicros,
  formatFullDate,
  formatRelativeTime,
  formatShortDateTime,
  formatTimeUntil,
} from "@/lib/format";
import {
  type EmailMessageRow,
  type ProviderEventRow,
  type SendAttemptRow,
  ATTEMPT_BADGE_TONES,
  EVENT_BADGE_TONES,
  badgeToneForStatus,
  humanizeStatus,
} from "./display";

interface MessageDetailModalProps {
  message: EmailMessageRow | null;
  onClose: () => void;
}

function prettyPrintPayload(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

export function MessageDetailModal({ message, onClose }: MessageDetailModalProps) {
  const [attempts, setAttempts] = useState<SendAttemptRow[]>([]);
  const [events, setEvents] = useState<ProviderEventRow[]>([]);
  const [detailLoading, setDetailLoading] = useState<boolean>(false);
  const [detailError, setDetailError] = useState<string>("");
  const [expandedPayloadId, setExpandedPayloadId] = useState<string | null>(null);

  useEffect(() => {
    if (!message) return;
    let cancelled = false;
    const load = async () => {
      setDetailLoading(true);
      setDetailError("");
      try {
        const [attemptData, eventData] = await Promise.all([
          listSendAttempts({ emailMessageId: message.id }) as Promise<SendAttemptRow[]>,
          listProviderEvents({ emailMessageId: message.id }) as Promise<ProviderEventRow[]>,
        ]);
        if (cancelled) return;
        setAttempts(attemptData);
        setEvents(eventData);
      } catch (err: unknown) {
        if (!cancelled) {
          setDetailError(err instanceof Error ? err.message : "An error occurred");
        }
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [message]);

  const attemptColumns = [
    { key: "attemptNumber", label: "#" },
    {
      key: "status",
      label: "Status",
      render: (v: unknown) => (
        <Badge color={ATTEMPT_BADGE_TONES[v as string] ?? "gray"} dot>
          {humanizeStatus(String(v))}
        </Badge>
      ),
    },
    {
      key: "providerName",
      label: "Provider",
      render: (v: unknown) => (v ? String(v) : "-"),
    },
    {
      key: "providerMessageId",
      label: "Provider ID",
      render: (v: unknown) =>
        v ? <code className="text-xs text-gray-500">{String(v).slice(0, 14)}…</code> : "-",
    },
    {
      key: "errorCode",
      label: "Error",
      render: (v: unknown, row: SendAttemptRow) =>
        v ? (
          <span title={row.errorMessage ?? undefined}>
            <Badge color="red">{String(v)}</Badge>
          </span>
        ) : (
          "-"
        ),
    },
    { key: "latencyMs", label: "Latency", render: (v: unknown) => (v ? `${v}ms` : "-") },
    {
      key: "costMicros",
      label: "Est. cost",
      render: (v: unknown) => formatCostMicros(v as string | null),
    },
    {
      key: "createdAt",
      label: "Time",
      render: (v: unknown) => (
        <span title={formatFullDate(v as string)}>{formatRelativeTime(v as string)}</span>
      ),
    },
  ];

  const eventColumns = [
    {
      key: "eventType",
      label: "Event",
      render: (v: unknown) => (
        <Badge color={EVENT_BADGE_TONES[v as string] ?? "gray"}>{humanizeStatus(String(v))}</Badge>
      ),
    },
    {
      key: "occurredAt",
      label: "Occurred",
      render: (v: unknown) => (
        <span title={formatFullDate(v as string)}>{formatRelativeTime(v as string)}</span>
      ),
    },
    {
      key: "rawPayload",
      label: "Payload",
      render: (v: unknown, row: ProviderEventRow) =>
        v ? (
          <button
            onClick={() => setExpandedPayloadId((current) => (current === row.id ? null : row.id))}
            className="text-xs text-[var(--color-accent)] hover:underline"
          >
            {expandedPayloadId === row.id ? "Hide" : "View"}
          </button>
        ) : (
          "-"
        ),
    },
  ];

  return (
    <>
      <Modal
        open={!!message}
        onClose={() => {
          setExpandedPayloadId(null);
          onClose();
        }}
        title="Message details"
        className="max-w-3xl"
      >
        {message && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 rounded-lg bg-gray-50 p-4 text-sm sm:grid-cols-2">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">From</p>
                <p className="mt-0.5 font-medium text-gray-900 break-all">{message.fromAddress}</p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">To</p>
                <p className="mt-0.5 font-medium text-gray-900 break-all">
                  {(Array.isArray(message.toAddresses)
                    ? message.toAddresses
                    : [message.toAddresses]
                  ).join(", ")}
                </p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Subject</p>
                <p className="mt-0.5 font-medium text-gray-900">{message.subject || "—"}</p>
              </div>
              <div className="flex items-center gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Status</p>
                <Badge color={badgeToneForStatus(message.status)} dot>
                  {humanizeStatus(message.status)}
                </Badge>
              </div>
              <div className="flex items-center gap-2">
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Mode</p>
                <Badge color={message.isTest ? "yellow" : "green"}>
                  {message.isTest ? "Test" : "Live"}
                </Badge>
                {message.tag && <Badge color="indigo">{message.tag}</Badge>}
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                  Est. cost
                </p>
                <p
                  className="mt-0.5 font-medium text-gray-900"
                  title="Estimated provider cost — not a provider invoice"
                >
                  {formatCostMicros(message.totalCostMicros)}
                </p>
              </div>
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Sent</p>
                <p
                  className="mt-0.5 font-medium text-gray-900"
                  title={formatFullDate(message.createdAt)}
                >
                  {formatRelativeTime(message.createdAt)}
                </p>
              </div>
              {message.scheduledAt && (
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                    Scheduled for
                  </p>
                  <p
                    className="mt-0.5 font-medium text-gray-900"
                    title={formatFullDate(message.scheduledAt)}
                  >
                    <time dateTime={message.scheduledAt}>
                      {formatShortDateTime(message.scheduledAt)}
                    </time>
                    {message.status === "scheduled" && (
                      <span className="ml-1 text-xs font-normal text-gray-500">
                        {formatTimeUntil(message.scheduledAt)}
                      </span>
                    )}
                  </p>
                </div>
              )}
            </div>

            {detailError && <Alert variant="error">{detailError}</Alert>}

            {(() => {
              const failed = attempts.filter((attempt) => attempt.status === "failed");
              const delivered = attempts.find((attempt) => attempt.status === "success");
              if (failed.length === 0) return null;
              const failedNames = failed
                .map((attempt) => attempt.providerName ?? "provider")
                .join(", ");
              if (delivered) {
                return (
                  <Alert variant="info">
                    Failed over from {failedNames} to {delivered.providerName ?? "provider"} which
                    delivered the message.
                  </Alert>
                );
              }
              return (
                <Alert variant="warning">
                  {failed.length > 1
                    ? `All ${failed.length} providers failed (${failedNames}).`
                    : `Provider ${failedNames} failed.`}{" "}
                  No provider delivered this message.
                </Alert>
              );
            })()}

            <div>
              <h4 className="text-sm font-semibold text-gray-900 mb-2">Send attempts</h4>
              {detailLoading ? (
                <div className="flex items-center justify-center py-6">
                  <Spinner size="sm" />
                </div>
              ) : (
                <Table
                  columns={attemptColumns}
                  data={attempts}
                  emptyMessage="No attempts recorded"
                />
              )}
            </div>

            <div>
              <h4 className="text-sm font-semibold text-gray-900 mb-2">Provider events</h4>
              {detailLoading ? (
                <div className="flex items-center justify-center py-6">
                  <Spinner size="sm" />
                </div>
              ) : (
                <Table columns={eventColumns} data={events} emptyMessage="No events received" />
              )}
              {(() => {
                const expanded = events.find((e) => e.id === expandedPayloadId);
                if (!expanded?.rawPayload) return null;
                return (
                  <pre className="mt-3 max-h-64 overflow-auto rounded-lg bg-gray-900 p-3 text-xs leading-relaxed text-gray-100">
                    {prettyPrintPayload(expanded.rawPayload)}
                  </pre>
                );
              })()}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}

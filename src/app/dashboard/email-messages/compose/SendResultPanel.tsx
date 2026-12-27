"use client";

import Link from "next/link";
import { Alert, Badge, Card } from "@/components/ui";
import { formatCostMicros } from "@/lib/format";
import type { DashboardSendResult } from "@/actions";

interface SendFailure {
  provider: string;
  providerName: string;
  errorCode: string;
  errorMessage: string;
}

interface SendResultPanelProps {
  result: DashboardSendResult;
}

function ResultRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <dt
        className="shrink-0 text-xs font-medium uppercase tracking-wide text-gray-400"
        title={hint}
      >
        {label}
      </dt>
      <dd className="min-w-0 break-all text-right text-sm text-gray-700">{children}</dd>
    </div>
  );
}

export function SendResultPanel({ result }: SendResultPanelProps) {
  const delivered = result.status === "delivered";
  const scheduled = result.status === "scheduled";
  const failures = (result.failures ?? []) as SendFailure[];

  return (
    <Card>
      <Card.Header>
        <div className="flex items-center gap-2">
          <i
            className={`fa-solid ${
              delivered
                ? "fa-circle-check text-green-500"
                : scheduled
                  ? "fa-clock text-[var(--color-accent)]"
                  : "fa-circle-exclamation text-red-500"
            }`}
          />
          <h3 className="text-sm font-semibold text-gray-900">
            {scheduled ? "Scheduled send" : "Last send"}
          </h3>
          <Badge color={delivered ? "green" : scheduled ? "indigo" : "red"} dot>
            {result.status}
          </Badge>
        </div>
      </Card.Header>
      <Card.Body className="space-y-3">
        <dl className="divide-y divide-gray-100">
          <ResultRow label="Message">
            <Link
              href="/dashboard/email-messages"
              className="font-medium text-[var(--color-accent)] underline"
            >
              {result.messageId}
            </Link>
          </ResultRow>
          {result.providerSlug && <ResultRow label="Provider">{result.providerSlug}</ResultRow>}
          {result.providerMessageId && (
            <ResultRow label="Provider ref">{result.providerMessageId}</ResultRow>
          )}
          {result.latencyMs !== undefined && result.latencyMs !== null && (
            <ResultRow label="Latency">{result.latencyMs}ms</ResultRow>
          )}
          {result.costMicros && (
            <ResultRow label="Est. cost" hint="Estimated provider cost — not a provider invoice">
              {formatCostMicros(result.costMicros)}
            </ResultRow>
          )}
          {result.error && (
            <ResultRow label="Error">
              <span className="text-red-600">{result.error}</span>
            </ResultRow>
          )}
        </dl>
        {failures.length > 0 && (
          <div className="space-y-2">
            {failures.map((failure) => (
              <Alert key={`${failure.provider}-${failure.errorCode}`} variant="error">
                <span className="font-medium">{failure.providerName}:</span> {failure.errorCode} —{" "}
                {failure.errorMessage}
              </Alert>
            ))}
          </div>
        )}
        <p className="text-xs text-gray-400">
          Full delivery history is available from the Delivery History page.
        </p>
      </Card.Body>
    </Card>
  );
}

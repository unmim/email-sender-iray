"use client";

import { useEffect, useState } from "react";
import { Modal, Table, Badge, LoadingState, Alert } from "@/components/ui";
import { getWebhookDeliveries } from "@/actions";
import { formatFullDate } from "@/lib/format";

interface WebhookDeliveryRow extends Record<string, unknown> {
  id: string;
  eventId: string;
  eventType: string;
  attempt: number;
  outcome: string;
  statusCode: number | null;
  error: string | null;
  createdAt: string;
}

interface DeliveryLogModalProps {
  open: boolean;
  organizationId: string | null;
  endpointId: string | null;
  endpointUrl: string;
  onClose: () => void;
}

const OUTCOME_COLORS: Record<string, "green" | "yellow" | "red" | "gray"> = {
  delivered: "green",
  retried: "yellow",
  disabled: "red",
  skipped: "gray",
};

export default function DeliveryLogModal({
  open,
  organizationId,
  endpointId,
  endpointUrl,
  onClose,
}: DeliveryLogModalProps) {
  const [rows, setRows] = useState<WebhookDeliveryRow[]>([]);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string>("");

  useEffect(() => {
    if (!open || !organizationId || !endpointId) return;
    let active = true;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const data = (await getWebhookDeliveries({
          organizationId,
          endpointId,
        })) as unknown as WebhookDeliveryRow[];
        if (!active) return;
        setRows(data);
      } catch (err: unknown) {
        if (active) setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
    };
  }, [open, organizationId, endpointId]);

  const columns = [
    {
      key: "createdAt",
      label: "When",
      render: (value: unknown) => formatFullDate(value as string),
    },
    {
      key: "eventType",
      label: "Event",
      render: (value: unknown) => <span className="font-mono text-xs">{String(value)}</span>,
    },
    { key: "attempt", label: "Attempt", render: (value: unknown) => String(value) },
    {
      key: "outcome",
      label: "Outcome",
      render: (value: unknown) => (
        <Badge color={OUTCOME_COLORS[String(value)] ?? "gray"}>{String(value)}</Badge>
      ),
    },
    {
      key: "statusCode",
      label: "Status",
      render: (value: unknown) => (value === null ? "—" : String(value)),
    },
    {
      key: "error",
      label: "Detail",
      render: (value: unknown) =>
        value ? <span className="text-xs text-gray-600">{String(value)}</span> : "—",
    },
  ];

  return (
    <Modal open={open} onClose={onClose} title="Delivery Log">
      <div className="space-y-4">
        <p className="text-sm text-gray-500 break-all">{endpointUrl}</p>
        {error && <Alert variant="error">{error}</Alert>}
        {loading ? (
          <LoadingState />
        ) : (
          <Table
            columns={columns}
            data={rows}
            emptyMessage="No delivery attempts recorded in the retention window."
          />
        )}
        <p className="text-xs text-gray-500">
          One row per attempt. Rows older than your plan&apos;s log retention are removed
          automatically.
        </p>
      </div>
    </Modal>
  );
}

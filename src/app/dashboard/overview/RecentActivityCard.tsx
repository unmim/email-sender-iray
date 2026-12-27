import Link from "next/link";
import { Badge, Card } from "@/components/ui";
import { formatRelativeTime } from "@/lib/format";
import { badgeToneForStatus, humanizeStatus } from "../email-messages/display";
import type { RecentMessage } from "./types";

interface RecentActivityCardProps {
  messages: RecentMessage[];
}

function recipientSummary(toAddresses: string[]): string {
  const [first, ...rest] = toAddresses;
  if (!first) return "No recipients";
  return rest.length > 0 ? `${first} +${rest.length} more` : first;
}

export function RecentActivityCard({ messages }: RecentActivityCardProps) {
  return (
    <Card>
      <Card.Header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-gray-900">Recent activity</h2>
        <Link
          href="/dashboard/email-messages"
          prefetch={false}
          className="text-sm font-medium text-[var(--color-accent)] hover:underline"
        >
          View delivery history
        </Link>
      </Card.Header>
      <Card.Body>
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
            <i className="fa-solid fa-envelope text-3xl text-gray-200" aria-hidden="true" />
            <p className="text-sm text-gray-500">No emails yet.</p>
            <Link
              href="/dashboard/email-messages/compose"
              prefetch={false}
              className="text-sm font-medium text-[var(--color-accent)] hover:underline"
            >
              Compose your first email
            </Link>
          </div>
        ) : (
          <ul className="divide-y divide-gray-100">
            {messages.map((message) => (
              <li
                key={message.id}
                className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-gray-900">
                    {message.subject || "(no subject)"}
                  </p>
                  <p className="truncate text-xs text-gray-500">
                    To {recipientSummary(message.toAddresses)} ·{" "}
                    {formatRelativeTime(message.createdAt)}
                  </p>
                </div>
                <Badge color={badgeToneForStatus(message.status)} dot>
                  {humanizeStatus(message.status)}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </Card.Body>
    </Card>
  );
}

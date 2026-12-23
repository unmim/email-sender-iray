"use client";

import { Button, Card, Textarea } from "@/components/ui";
import { ADMIN_ONLY_HINT } from "@/lib/org-role";
import { SectionHeader } from "./SectionHeader";

interface ContentFieldsProps {
  htmlBody: string;
  onHtmlBodyChange: (value: string) => void;
  textBody: string;
  onTextBodyChange: (value: string) => void;
  canSend: boolean;
  isAdmin: boolean;
  sending: boolean;
  onSend: () => void;
  scheduledAt?: string;
}

export function ContentFields({
  htmlBody,
  onHtmlBodyChange,
  textBody,
  onTextBodyChange,
  canSend,
  isAdmin,
  sending,
  onSend,
  scheduledAt,
}: ContentFieldsProps) {
  return (
    <Card>
      <Card.Body>
        <SectionHeader icon="fa-file-lines" title="Content" hint="HTML and plain-text bodies" />
        <div className="space-y-4">
          <Textarea
            label="HTML body"
            rows={8}
            placeholder="<p>Hello {{company}},</p><p>Your message here.</p>"
            value={htmlBody}
            onChange={(e) => onHtmlBodyChange(e.target.value)}
            className="font-mono"
          />
          <Textarea
            label="Plain-text body (optional)"
            rows={4}
            placeholder="Hello {{company}}, your message here."
            value={textBody}
            onChange={(e) => onTextBodyChange(e.target.value)}
            className="font-mono"
          />
          <p className="text-xs text-gray-500">
            Variables: {"{{name}}"} (sender), {"{{email}}"} (from address), {"{{company}}"}{" "}
            (organization). At least one body is required.
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-3 border-t border-gray-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-gray-500">
            {!isAdmin
              ? ADMIN_ONLY_HINT
              : canSend
                ? scheduledAt
                  ? "Ready to schedule through the same engine as the API."
                  : "Ready to send through the same engine as the API."
                : "Fill in sender, recipients, subject and one body to send."}
          </p>
          <Button
            onClick={onSend}
            loading={sending}
            disabled={!canSend || !isAdmin}
            title={isAdmin ? undefined : ADMIN_ONLY_HINT}
          >
            <i className="fa-solid fa-paper-plane" aria-hidden="true" />
            {scheduledAt ? "Schedule Email" : "Send Email"}
          </Button>
        </div>
      </Card.Body>
    </Card>
  );
}

"use client";

import { Button, Card } from "@/components/ui";
import { EmailPreviewPanel } from "@/components/email/EmailPreviewPanel";

interface PreviewPanelProps {
  html: string;
  text: string;
  loading: boolean;
  onRefresh: () => void;
}

export function PreviewPanel({ html, text, loading, onRefresh }: PreviewPanelProps) {
  return (
    <Card>
      <Card.Header className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <i className="fa-solid fa-eye text-[var(--color-accent)]" />
          <h3 className="text-sm font-semibold text-gray-900">Preview</h3>
        </div>
        <Button variant="secondary" size="sm" onClick={onRefresh} loading={loading}>
          <i className="fa-solid fa-rotate" />
          Refresh
        </Button>
      </Card.Header>
      <Card.Body>
        <EmailPreviewPanel
          html={html}
          text={text}
          loading={loading}
          emptyHint="Write your content, then click Refresh to render it through your template."
        />
      </Card.Body>
    </Card>
  );
}

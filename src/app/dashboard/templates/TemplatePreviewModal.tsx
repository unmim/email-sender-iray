"use client";

import { Modal } from "@/components/ui";
import { EmailPreviewPanel } from "@/components/email/EmailPreviewPanel";

interface TemplatePreviewModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  html: string;
  text: string;
  loading: boolean;
}

export function TemplatePreviewModal({
  open,
  onClose,
  title,
  html,
  text,
  loading,
}: TemplatePreviewModalProps) {
  return (
    <Modal open={open} onClose={onClose} title={title} className="max-w-3xl">
      <EmailPreviewPanel html={html} text={text} loading={loading} />
    </Modal>
  );
}

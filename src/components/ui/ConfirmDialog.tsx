"use client";

import { useId } from "react";
import Modal from "./Modal";
import Button from "./Button";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export default function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  loading = false,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const descriptionId = useId();

  return (
    <Modal
      open={open}
      onClose={loading ? () => undefined : onClose}
      title={title}
      descriptionId={descriptionId}
      className="max-w-md"
    >
      <p id={descriptionId} className="text-sm text-gray-600">
        {message}
      </p>
      <div className="mt-6 flex justify-end gap-3">
        <Button variant="secondary" type="button" onClick={onClose} disabled={loading}>
          {cancelLabel}
        </Button>
        <Button variant="danger" type="button" onClick={onConfirm} loading={loading}>
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

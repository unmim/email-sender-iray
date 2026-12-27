"use client";

import { Modal, Input, Button } from "@/components/ui";
import { formatFullDate } from "@/lib/format";

interface SecretOnceModalProps {
  open: boolean;
  title: string;
  secret: string;
  previousSecretExpiresAt?: string | null;
  onClose: () => void;
}

export default function SecretOnceModal({
  open,
  title,
  secret,
  previousSecretExpiresAt,
  onClose,
}: SecretOnceModalProps) {
  const copySecret = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(secret);
    } catch {
      return;
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="space-y-4">
        <Input label="Signing Secret" value={secret} readOnly />
        <p className="text-sm text-gray-600">Copy this secret now. It will not be shown again.</p>
        {previousSecretExpiresAt && (
          <p className="text-sm text-gray-600">
            Deliveries are signed with both secrets until{" "}
            <span className="font-medium">{formatFullDate(previousSecretExpiresAt)}</span>. After
            that only the new secret is used.
          </p>
        )}
        <p className="text-xs text-gray-500">
          Sent as the Standard Webhooks signing secret in the <code>svix-signature</code> header
          (HMAC-SHA256 over <code>id.timestamp.body</code>). Verify with any Standard Webhooks
          library.
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="secondary" type="button" onClick={copySecret}>
            Copy secret
          </Button>
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        </div>
      </div>
    </Modal>
  );
}

"use client";

import { useState, type FormEvent } from "react";
import { Modal, Input, Button, Alert } from "@/components/ui";
import { sendProviderTestEmail } from "@/actions";
import type { EmailProvider } from "./display";

interface TestSendResultState {
  status: string;
  providerMessageId?: string;
  latencyMs?: number;
  error?: string;
}

interface TestSendModalProps {
  open: boolean;
  organizationId: string;
  target: EmailProvider | null;
  onClose: () => void;
  onSent: () => Promise<void>;
}

export function TestSendModal({
  open,
  organizationId,
  target,
  onClose,
  onSent,
}: TestSendModalProps) {
  const [testForm, setTestForm] = useState<{ fromAddress: string; toAddress: string }>({
    fromAddress: "",
    toAddress: "",
  });
  const [testLoading, setTestLoading] = useState<boolean>(false);
  const [testResult, setTestResult] = useState<TestSendResultState | null>(null);
  const [testError, setTestError] = useState<string>("");

  const close = () => {
    setTestResult(null);
    setTestError("");
    onClose();
  };

  const handleTestSend = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!target) return;
    setTestLoading(true);
    setTestResult(null);
    setTestError("");
    try {
      const result = (await sendProviderTestEmail({
        organizationId,
        emailProviderId: target.id,
        fromAddress: testForm.fromAddress,
        toAddress: testForm.toAddress,
      })) as TestSendResultState;
      setTestResult(result);
      await onSent();
    } catch (err: unknown) {
      setTestError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setTestLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={close} title="Send Test Email">
      {target && (
        <form onSubmit={handleTestSend} className="space-y-4">
          <p className="text-sm text-gray-500">
            Sends a test email through{" "}
            <span className="font-medium text-gray-900">{target.displayName}</span> only, bypassing
            routing rules. Health is updated with the result.
          </p>
          <Input
            label="From"
            type="email"
            placeholder="you@yourdomain.com"
            value={testForm.fromAddress}
            onChange={(e) => setTestForm({ ...testForm, fromAddress: e.target.value })}
            required
          />
          <Input
            label="To"
            type="email"
            placeholder="recipient@example.com"
            value={testForm.toAddress}
            onChange={(e) => setTestForm({ ...testForm, toAddress: e.target.value })}
            required
          />
          {testError && <Alert variant="error">{testError}</Alert>}
          {testResult && (
            <Alert variant={testResult.status === "delivered" ? "success" : "error"}>
              {[
                `Status: ${testResult.status}`,
                testResult.providerMessageId ? `Provider ID: ${testResult.providerMessageId}` : "",
                testResult.latencyMs !== undefined ? `Latency: ${testResult.latencyMs}ms` : "",
                testResult.error ? testResult.error : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </Alert>
          )}
          <div className="flex justify-end gap-3 pt-2">
            <Button variant="secondary" type="button" onClick={close}>
              Close
            </Button>
            <Button type="submit" loading={testLoading}>
              <i className="fa-solid fa-paper-plane" aria-hidden="true" /> Send Test
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}

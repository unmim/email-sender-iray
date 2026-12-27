"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Input, Select } from "@/components/ui";
import {
  checkDomainProviderVerification,
  setDomainProviderVerificationRecords,
  startDomainProviderVerification,
} from "@/actions";
import type { StartDomainProviderVerificationResult } from "@/actions/domain-provider-verifications/start";
import type {
  DomainVerificationRecordResult,
  DnsRecordExpectation,
} from "@/lib/domain-verification/types";

interface DomainVerificationPanelProps {
  sendingDomainId: string;
  domain: string;
  emailProviderId: string;
  providerName: string;
  onClose: () => void;
  onChanged: () => void;
}

interface EditableRecord {
  type: "TXT" | "CNAME";
  name: string;
  value: string;
}

interface VerificationState {
  id: string;
  status: string;
  lastCheckedAt: string | null;
  verifiedAt: string | null;
}

const STATUS_COLORS: Record<string, "yellow" | "green" | "red" | "gray"> = {
  pending: "yellow",
  verified: "green",
  failed: "red",
};

const RECORD_STATE_LABELS: Record<string, { label: string; color: "green" | "red" | "yellow" }> = {
  matched: { label: "matched", color: "green" },
  mismatched: { label: "wrong value", color: "red" },
  missing: { label: "not published", color: "yellow" },
};

function toEditable(records: DnsRecordExpectation[]): EditableRecord[] {
  return records.map((record) => ({
    type: record.type,
    name: record.name,
    value: record.value,
  }));
}

export default function DomainVerificationPanel({
  sendingDomainId,
  domain,
  emailProviderId,
  providerName,
  onClose,
  onChanged,
}: DomainVerificationPanelProps) {
  const [verification, setVerification] = useState<VerificationState | null>(null);
  const [records, setRecords] = useState<EditableRecord[]>([]);
  const [results, setResults] = useState<DomainVerificationRecordResult[]>([]);
  const [instructions, setInstructions] = useState<string>("");
  const [providerError, setProviderError] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(true);
  const [checking, setChecking] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);

  const applyResult = useCallback((result: StartDomainProviderVerificationResult): void => {
    setVerification({
      id: result.verification.id,
      status: result.verification.status,
      lastCheckedAt: result.verification.lastCheckedAt,
      verifiedAt: result.verification.verifiedAt,
    });
    setRecords(toEditable(result.verification.dnsRecords ?? []));
    setInstructions(result.instructions ?? "");
    setProviderError(result.providerError ?? "");
    setResults([]);
  }, []);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError("");
    try {
      const result = await startDomainProviderVerification({
        sendingDomainId,
        emailProviderId,
      });
      applyResult(result);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  }, [sendingDomainId, emailProviderId, applyResult]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        const result = await startDomainProviderVerification({
          sendingDomainId,
          emailProviderId,
        });
        if (!active) return;
        applyResult(result);
      } catch (err: unknown) {
        if (active) setError(err instanceof Error ? err.message : "An error occurred");
      } finally {
        if (active) setLoading(false);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, [sendingDomainId, emailProviderId, applyResult]);

  const handleSave = async (): Promise<void> => {
    if (!verification) return;
    setSaving(true);
    setError("");
    try {
      const result = await setDomainProviderVerificationRecords({
        id: verification.id,
        records: records.map((record) => ({
          type: record.type,
          name: record.name,
          value: record.value,
        })),
      });
      setVerification((current) =>
        current
          ? { ...current, status: result.status, lastCheckedAt: result.lastCheckedAt }
          : current,
      );
      setResults([]);
      onChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setSaving(false);
    }
  };

  const handleCheck = async (): Promise<void> => {
    if (!verification) return;
    setChecking(true);
    setError("");
    try {
      const result = await checkDomainProviderVerification({ id: verification.id });
      setVerification({
        id: result.verification.id,
        status: result.verification.status,
        lastCheckedAt: result.verification.lastCheckedAt,
        verifiedAt: result.verification.verifiedAt,
      });
      setResults(result.result.records);
      if (result.result.resolverError) {
        setError("The DNS resolver could not be reached — try again in a moment.");
      }
      onChanged();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setChecking(false);
    }
  };

  const updateRecord = (index: number, patch: Partial<EditableRecord>): void => {
    setRecords((current) =>
      current.map((record, position) => (position === index ? { ...record, ...patch } : record)),
    );
  };

  const removeRecord = (index: number): void => {
    setRecords((current) => current.filter((_, position) => position !== index));
  };

  const addRecord = (): void => {
    setRecords((current) => [...current, { type: "TXT", name: "", value: "" }]);
  };

  const resultFor = (name: string, value: string): DomainVerificationRecordResult | undefined =>
    results.find((entry) => entry.name === name && entry.expected === value);

  if (loading) {
    return <p className="text-sm text-gray-500">Loading the DNS records…</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-sm font-medium text-gray-900">{domain}</p>
          <p className="text-xs text-gray-500">{providerName}</p>
        </div>
        {verification && (
          <Badge color={STATUS_COLORS[verification.status] ?? "gray"} dot>
            {verification.status}
          </Badge>
        )}
      </div>

      {error && <Alert variant="error">{error}</Alert>}
      {providerError && <Alert variant="warning">{providerError}</Alert>}
      {instructions && <Alert variant="info">{instructions}</Alert>}

      <div className="space-y-3">
        <p className="text-sm text-gray-600">
          Publish these records with your DNS provider, then check them. ESIray resolves them over
          DNS-over-HTTPS and compares the published values. &ldquo;verified&rdquo; means every
          record ESIray knows about is published with the expected value &mdash; some providers also
          send their own confirmation email, which you accept at the provider.
        </p>

        {records.length === 0 && (
          <p className="text-sm text-gray-500">
            No DNS records yet. Add the records your provider asks for.
          </p>
        )}

        {records.map((record, index) => {
          const result = resultFor(record.name, record.value);
          const state = result ? RECORD_STATE_LABELS[result.state] : null;
          return (
            <div key={index} className="rounded-lg border border-gray-200 p-3 space-y-2">
              <div className="flex gap-2">
                <Select
                  aria-label="Record type"
                  fullWidth={false}
                  className="w-24"
                  value={record.type}
                  onChange={(e) =>
                    updateRecord(index, { type: e.target.value as EditableRecord["type"] })
                  }
                >
                  <option value="TXT">TXT</option>
                  <option value="CNAME">CNAME</option>
                </Select>
                <Input
                  aria-label="Record name"
                  placeholder="resend._domainkey.example.com"
                  value={record.name}
                  onChange={(e) => updateRecord(index, { name: e.target.value })}
                />
                <button
                  type="button"
                  aria-label={`Remove DNS record ${record.name || index + 1}`}
                  onClick={() => removeRecord(index)}
                  className="text-red-500 hover:text-red-700 px-2"
                >
                  <i className="fa-solid fa-xmark" aria-hidden="true" />
                </button>
              </div>
              <Input
                aria-label="Record value"
                placeholder="v=spf1 include:…"
                value={record.value}
                onChange={(e) => updateRecord(index, { value: e.target.value })}
              />
              {result && (
                <p className="text-xs text-gray-600">
                  {state ? <Badge color={state.color}>{state.label}</Badge> : null}{" "}
                  {result.found.length > 0 ? (
                    <span className="break-all">Published: {result.found.join(" | ")}</span>
                  ) : (
                    <span>No record published for this name yet.</span>
                  )}
                </p>
              )}
            </div>
          );
        })}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" type="button" onClick={addRecord}>
            <i className="fa-solid fa-plus" aria-hidden="true" /> Add record
          </Button>
          <Button
            size="sm"
            type="button"
            onClick={handleSave}
            loading={saving}
            disabled={!verification}
          >
            Save records
          </Button>
          <Button
            size="sm"
            variant="secondary"
            type="button"
            onClick={handleCheck}
            loading={checking}
            disabled={!verification}
          >
            <i className="fa-solid fa-rotate" aria-hidden="true" /> Check DNS records
          </Button>
          <Button size="sm" variant="secondary" type="button" onClick={load} loading={loading}>
            Reload from provider
          </Button>
        </div>
      </div>

      <div className="flex justify-end pt-2 border-t border-gray-100">
        <Button variant="secondary" type="button" onClick={onClose}>
          Close
        </Button>
      </div>
    </div>
  );
}

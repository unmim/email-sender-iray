"use client";

import { useState, useEffect, useCallback, type FormEvent } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  LoadingState,
  Table,
  Textarea,
  useToast,
} from "@/components/ui";
import {
  issueAdminPasswordReset,
  listAdminPasswordResets,
  type AdminPasswordResetRow,
  type AdminPasswordResetStatus,
  type IssuedAdminPasswordReset,
} from "@/actions/admin-password-resets";
import { useAuth } from "@/components/auth/SessionProvider";
import { formatFullDate } from "@/lib/format";

const STATUS_LABELS: Record<
  AdminPasswordResetStatus,
  { label: string; color: "green" | "yellow" | "gray" | "red" }
> = {
  active: { label: "Active", color: "yellow" },
  used: { label: "Used", color: "green" },
  revoked: { label: "Replaced", color: "gray" },
  expired: { label: "Expired", color: "gray" },
};

export default function AdminPasswordResetsPage() {
  const { user, isPending } = useAuth();
  const toast = useToast();
  const isPlatformAdmin = (user?.role ?? "").split(",").some((role) => role.trim() === "admin");

  const [email, setEmail] = useState<string>("");
  const [reason, setReason] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [issued, setIssued] = useState<IssuedAdminPasswordReset | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [rows, setRows] = useState<AdminPasswordResetRow[]>([]);
  const [loading, setLoading] = useState<boolean>(true);

  const load = useCallback(async () => {
    try {
      const data = await listAdminPasswordResets();
      setRows(data);
      setError("");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    }
  }, []);

  useEffect(() => {
    if (isPending || !isPlatformAdmin) return;
    let active = true;
    listAdminPasswordResets()
      .then((data) => {
        if (!active) return;
        setRows(data);
        setError("");
      })
      .catch((err: unknown) => {
        if (active) setError(err instanceof Error ? err.message : "An error occurred");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [isPending, isPlatformAdmin]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setIssued(null);
    setCopied(false);
    setSubmitting(true);
    try {
      const result = await issueAdminPasswordReset({ email, reason });
      setIssued(result);
      setEmail("");
      setReason("");
      toast.showToast("Recovery link issued.");
      await load();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError("Could not copy to clipboard — select and copy the link manually.");
    }
  };

  if (!isPending && !isPlatformAdmin) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Password resets</h1>
          <p className="text-sm text-gray-500 mt-1">
            Platform administration — operator-assisted password recovery.
          </p>
        </div>
        <Alert variant="error">
          This page is restricted to platform administrators. Sign in with an administrator account
          to help a user recover their account.
        </Alert>
      </div>
    );
  }

  if (isPending || (loading && rows.length === 0)) return <LoadingState />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Password resets</h1>
        <p className="text-sm text-gray-500 mt-1">
          Email delivery is not available during the beta, so a user who has lost their password
          cannot reset it themselves. Issue a single-use recovery link and deliver it to the address
          on file yourself.
        </p>
      </div>

      <Alert variant="warning" title="Verify the requester before you issue a link">
        A recovery link gives full access to the account. Confirm out of band that the requester
        really owns the address on file — for example by replying to an email the account already
        owns, or through the contact channel they used to reach you. Record that check in the
        verification note; it is stored in the platform audit trail.
      </Alert>

      {error && <Alert variant="error">{error}</Alert>}

      {issued && (
        <Alert variant="success" title="Recovery link issued — copy it now">
          <div className="space-y-2">
            <p>
              This link is shown once and is never stored in readable form. Send it to{" "}
              <strong>{issued.email}</strong> yourself through a channel you trust; ESIray does not
              send it. It works once and expires in {issued.expiresInMinutes} minutes (at{" "}
              {formatFullDate(issued.expiresAt)}). Every existing session for that account was
              signed out.
            </p>
            <code className="block break-all rounded bg-white/60 px-2 py-1 text-xs">
              {issued.url}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleCopy(issued.url)}
            >
              {copied ? "Copied" : "Copy link"}
            </Button>
          </div>
        </Alert>
      )}

      <Card className="p-6">
        <h2 className="text-base font-semibold text-gray-900 mb-4">Issue a recovery link</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Account email"
            type="email"
            icon="fa-envelope"
            placeholder="user@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
            autoComplete="off"
            hint="The address must belong to an existing account."
          />
          <Textarea
            label="Verification note"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="How you confirmed the requester owns this address (e.g. 'Replied from the account address to their support email on 2026-11-16')."
            required
          />
          <Button type="submit" loading={submitting} disabled={submitting}>
            Issue recovery link
          </Button>
        </form>
      </Card>

      <Card>
        <div className="p-6 pb-0">
          <h2 className="text-base font-semibold text-gray-900">Recent recovery links</h2>
          <p className="text-sm text-gray-500 mt-1">
            Metadata only — tokens are never stored or displayed. Issuing a new link replaces any
            still-active link for the same account.
          </p>
        </div>
        <Table<AdminPasswordResetRow>
          columns={[
            { key: "email", label: "Account" },
            {
              key: "status",
              label: "Status",
              render: (_value, row) => (
                <Badge color={STATUS_LABELS[row.status].color}>
                  {STATUS_LABELS[row.status].label}
                </Badge>
              ),
            },
            {
              key: "createdAt",
              label: "Issued",
              render: (_value, row) => formatFullDate(row.createdAt),
            },
            {
              key: "expiresAt",
              label: "Expires",
              render: (_value, row) => formatFullDate(row.expiresAt),
            },
            {
              key: "issuedByEmail",
              label: "Issued by",
              render: (_value, row) => row.issuedByEmail ?? "—",
            },
            {
              key: "reason",
              label: "Verification note",
              render: (_value, row) => (
                <span className="block max-w-xs truncate" title={row.reason ?? ""}>
                  {row.reason ?? "—"}
                </span>
              ),
            },
          ]}
          data={rows}
          emptyMessage="No recovery links have been issued yet."
        />
      </Card>
    </div>
  );
}

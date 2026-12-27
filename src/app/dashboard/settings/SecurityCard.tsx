"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Alert, Badge, Button, Card, ConfirmDialog, Input, LoadingState } from "@/components/ui";
import { authClient } from "@/lib/auth-client";

interface LinkedAccount {
  id: string;
  providerId: string;
}

const CREDENTIAL_PROVIDER = "credential";
const GOOGLE_PROVIDER = "google";
const MIN_PASSWORD_LENGTH = 8;

function parseAccounts(data: unknown): LinkedAccount[] {
  if (!Array.isArray(data)) return [];

  return data.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const { id, providerId } = entry as { id?: unknown; providerId?: unknown };
    if (typeof id !== "string" || typeof providerId !== "string") return [];
    return [{ id, providerId }];
  });
}

function providerLabel(providerId: string): string {
  if (providerId === GOOGLE_PROVIDER) return "Google";
  if (providerId === CREDENTIAL_PROVIDER) return "Email and password";
  return providerId;
}

export function SecurityCard() {
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [reloadKey, setReloadKey] = useState<number>(0);
  const [error, setError] = useState<string>("");
  const [notice, setNotice] = useState<string>("");
  const [linking, setLinking] = useState<boolean>(false);
  const [unlinkTarget, setUnlinkTarget] = useState<LinkedAccount | null>(null);
  const [unlinking, setUnlinking] = useState<boolean>(false);
  const [currentPassword, setCurrentPassword] = useState<string>("");
  const [newPassword, setNewPassword] = useState<string>("");
  const [confirmPassword, setConfirmPassword] = useState<string>("");
  const [savingPassword, setSavingPassword] = useState<boolean>(false);

  useEffect(() => {
    let active = true;

    const load = async () => {
      try {
        const { data, error: listError } = await authClient.listAccounts();
        if (!active) return;
        if (listError) {
          setError(listError.message || "Could not load your linked accounts");
          return;
        }
        setAccounts(parseAccounts(data));
      } catch {
        if (active) setError("Could not load your linked accounts");
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => {
      active = false;
    };
  }, [reloadKey]);

  const hasGoogle = accounts.some((account) => account.providerId === GOOGLE_PROVIDER);
  const hasPassword = accounts.some((account) => account.providerId === CREDENTIAL_PROVIDER);

  const handleConnectGoogle = async () => {
    setError("");
    setNotice("");
    setLinking(true);
    try {
      const { error: linkError } = await authClient.linkSocial({
        provider: "google",
        callbackURL: `${window.location.origin}/dashboard/settings`,
        errorCallbackURL: "/oauth-error?flow=link",
      });
      if (linkError) {
        setError(linkError.message || "Could not connect Google");
      }
    } catch {
      setError("Could not connect Google");
    } finally {
      setLinking(false);
    }
  };

  const handleUnlink = async () => {
    if (!unlinkTarget) return;
    setError("");
    setNotice("");
    setUnlinking(true);
    try {
      const { error: unlinkError } = await authClient.unlinkAccount({
        accountId: unlinkTarget.id,
      });
      if (unlinkError) {
        setError(unlinkError.message || "Could not disconnect this account");
        return;
      }
      setNotice(`${providerLabel(unlinkTarget.providerId)} has been disconnected.`);
      setUnlinkTarget(null);
      setLoading(true);
      setReloadKey((key) => key + 1);
    } catch {
      setError("Could not disconnect this account");
    } finally {
      setUnlinking(false);
    }
  };

  const handleChangePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setNotice("");

    if (newPassword !== confirmPassword) {
      setError("New passwords do not match");
      return;
    }

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
      return;
    }

    setSavingPassword(true);
    try {
      const { error: changeError } = await authClient.changePassword({
        currentPassword,
        newPassword,
        revokeOtherSessions: true,
      });

      if (changeError) {
        setError(changeError.message || "Could not change your password");
        return;
      }

      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice("Password updated. Other sessions were signed out.");
    } catch {
      setError("Could not change your password");
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <Card>
      <Card.Header>
        <h2 className="text-base font-semibold text-gray-900">Security</h2>
      </Card.Header>
      <Card.Body className="space-y-6">
        {error && <Alert variant="error">{error}</Alert>}
        {notice && <Alert variant="success">{notice}</Alert>}

        <div>
          <h3 className="text-sm font-semibold text-gray-900">Sign-in methods</h3>
          <p className="mt-1 text-sm text-gray-500">
            Accounts can be connected, but never merged automatically by email address.
          </p>

          {loading ? (
            <LoadingState />
          ) : (
            <ul className="mt-3 divide-y divide-gray-100">
              {accounts.map((account) => (
                <li
                  key={account.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-3"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-sm text-gray-700">
                      {providerLabel(account.providerId)}
                    </span>
                    <Badge color="green" dot>
                      Connected
                    </Badge>
                  </div>
                  {account.providerId === GOOGLE_PROVIDER && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={accounts.length <= 1}
                      title={
                        accounts.length <= 1
                          ? "Add a password or another sign-in method before disconnecting Google."
                          : undefined
                      }
                      onClick={() => setUnlinkTarget(account)}
                    >
                      Disconnect
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!loading && !hasGoogle && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-gray-500">
                Connect Google to sign in without typing a password.
              </p>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                loading={linking}
                onClick={handleConnectGoogle}
              >
                Connect Google
              </Button>
            </div>
          )}
        </div>

        <div className="border-t border-gray-100 pt-6">
          <h3 className="text-sm font-semibold text-gray-900">Password</h3>

          {loading ? null : hasPassword ? (
            <form onSubmit={handleChangePassword} className="mt-3 space-y-4">
              <Input
                label="Current password"
                type="password"
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                required
                autoComplete="current-password"
              />
              <Input
                label="New password"
                type="password"
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
              />
              <Input
                label="Confirm new password"
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
              />
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-gray-500">
                  Changing your password signs out other sessions.
                </p>
                <Button type="submit" loading={savingPassword}>
                  Change password
                </Button>
              </div>
            </form>
          ) : (
            <p className="mt-2 text-sm text-gray-500">
              This account signs in with Google and has no password. Password reset is not available
              until a password sign-in method is added.
            </p>
          )}
        </div>
      </Card.Body>

      <ConfirmDialog
        open={unlinkTarget !== null}
        title="Disconnect this sign-in method?"
        message="You will no longer be able to sign in with it. Your ESIray data and organization membership stay unchanged."
        confirmLabel="Disconnect"
        loading={unlinking}
        onConfirm={handleUnlink}
        onClose={() => setUnlinkTarget(null)}
      />
    </Card>
  );
}

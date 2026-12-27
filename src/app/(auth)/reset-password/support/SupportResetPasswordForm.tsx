"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Alert, Button, Input } from "@/components/ui";
import { completeAdminPasswordReset } from "@/actions/admin-password-resets";
import { SUPPORT_CONTACT_PATH, SUPPORT_EMAIL } from "@/lib/support-contact";

const LINK_STYLES =
  "block text-center text-sm font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-dark)]";

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

interface SupportResetPasswordFormProps {
  token: string;
}

export function SupportResetPasswordForm({ token }: SupportResetPasswordFormProps) {
  const [password, setPassword] = useState<string>("");
  const [confirmPassword, setConfirmPassword] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [completed, setCompleted] = useState<boolean>(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }

    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
      return;
    }

    setLoading(true);

    try {
      await completeAdminPasswordReset({ token, newPassword: password });
      setCompleted(true);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : "This recovery link is invalid or has expired. Contact support for a new one.",
      );
    } finally {
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <div className="space-y-4">
        <Alert variant="error" title="Recovery link is invalid">
          This link is missing its recovery code. Contact support and we will issue a new one.
        </Alert>
        <a href={`mailto:${SUPPORT_EMAIL}`} className={LINK_STYLES}>
          {SUPPORT_EMAIL}
        </a>
        <Link href={SUPPORT_CONTACT_PATH} className={LINK_STYLES}>
          Contact page
        </Link>
        <Link href="/login" className={LINK_STYLES}>
          Back to sign in
        </Link>
      </div>
    );
  }

  if (completed) {
    return (
      <div className="space-y-4">
        <Alert variant="success" title="Password updated">
          Your password has been changed and every other session was signed out. Sign in with your
          new password.
        </Alert>
        <Link href="/login" className={LINK_STYLES}>
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <Alert variant="error">{error}</Alert>}

      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="New password"
          type="password"
          icon="fa-lock"
          placeholder={`Min. ${MIN_PASSWORD_LENGTH} characters`}
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          minLength={MIN_PASSWORD_LENGTH}
          maxLength={MAX_PASSWORD_LENGTH}
          autoComplete="new-password"
        />
        <Input
          label="Confirm new password"
          type="password"
          icon="fa-lock"
          placeholder="Repeat your new password"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          required
          minLength={MIN_PASSWORD_LENGTH}
          maxLength={MAX_PASSWORD_LENGTH}
          autoComplete="new-password"
        />
        <Button type="submit" loading={loading} className="w-full" size="lg">
          Set new password
        </Button>
      </form>

      <p className="text-center text-xs text-gray-500">
        This link works once and expires 30 minutes after it was issued. Need a new one? Contact{" "}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="font-medium underline underline-offset-2">
          {SUPPORT_EMAIL}
        </a>
        .
      </p>

      <Link href="/login" className={LINK_STYLES}>
        Back to sign in
      </Link>
    </div>
  );
}

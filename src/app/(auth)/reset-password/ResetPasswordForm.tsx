"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Alert, Button, Input } from "@/components/ui";
import { authClient } from "@/lib/auth-client";

const LINK_STYLES =
  "block text-center text-sm font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-dark)]";

interface ResetPasswordFormProps {
  token: string;
}

export function ResetPasswordForm({ token }: ResetPasswordFormProps) {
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

    if (password.length < 8) {
      setError("Password must be at least 8 characters");
      return;
    }

    setLoading(true);

    try {
      const { error: resetError } = await authClient.resetPassword({
        newPassword: password,
        token,
      });

      if (resetError) {
        throw new Error(
          resetError.message || "This reset link is invalid or has expired. Request a new one.",
        );
      }

      setCompleted(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  if (!token) {
    return (
      <div className="space-y-4">
        <Alert variant="error" title="Reset link is invalid">
          This link is missing its reset token. Request a new password reset link.
        </Alert>
        <Link href="/forgot-password" className={LINK_STYLES}>
          Request a new link
        </Link>
      </div>
    );
  }

  if (completed) {
    return (
      <div className="space-y-4">
        <Alert variant="success" title="Password updated">
          Your password has been changed and other sessions were signed out. Sign in with your new
          password.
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
          placeholder="Min. 8 characters"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
          minLength={8}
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
          minLength={8}
          autoComplete="new-password"
        />
        <Button type="submit" loading={loading} className="w-full" size="lg">
          Set new password
        </Button>
      </form>

      <Link href="/forgot-password" className={LINK_STYLES}>
        Request a new link
      </Link>
    </div>
  );
}

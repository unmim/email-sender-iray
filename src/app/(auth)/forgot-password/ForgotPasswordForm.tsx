"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Alert, Button, Input } from "@/components/ui";
import { authClient } from "@/lib/auth-client";

export function ForgotPasswordForm() {
  const [email, setEmail] = useState<string>("");
  const [submitted, setSubmitted] = useState<boolean>(false);
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const { error: requestError } = await authClient.requestPasswordReset({
        email,
        redirectTo: "/reset-password",
      });

      if (requestError) {
        throw new Error(requestError.message || "Could not start the password reset");
      }

      setSubmitted(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  if (submitted) {
    return (
      <div className="space-y-4">
        <Alert variant="success" title="Check your inbox">
          If an account exists for {email}, a password reset link is on its way. The link expires in
          one hour.
        </Alert>
        <Link
          href="/login"
          className="block text-center text-sm font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-dark)]"
        >
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {error && <Alert variant="error">{error}</Alert>}

      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Email"
          type="email"
          icon="fa-envelope"
          placeholder="you@example.com"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
          autoComplete="email"
        />
        <Button type="submit" loading={loading} className="w-full" size="lg">
          Send reset link
        </Button>
      </form>

      <Link
        href="/login"
        className="block text-center text-sm font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-dark)]"
      >
        Back to sign in
      </Link>
    </div>
  );
}

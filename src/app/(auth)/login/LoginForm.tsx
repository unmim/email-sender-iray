"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "@/lib/auth-client";
import { resolveAuthCallbackUrl } from "@/lib/auth-redirect";
import { Input, Button, Alert } from "@/components/ui";
import { GoogleSignInButton } from "@/components/auth/GoogleSignInButton";
import { PasswordResetUnavailable } from "@/components/auth/PasswordResetUnavailable";

interface LoginFormProps {
  /** False when transactional email cannot be delivered on this deployment. */
  passwordResetAvailable: boolean;
  /** Why password reset is unavailable, used for the wording. */
  passwordResetReason:
    "binding-not-configured" | "sender-not-configured" | "delivery-disabled" | null;
  /** False when this deployment has no Google OAuth credentials configured. */
  googleSignInAvailable: boolean;
}

export function LoginForm({
  passwordResetAvailable,
  passwordResetReason,
  googleSignInAvailable,
}: LoginFormProps) {
  const router = useRouter();
  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError("");
    setLoading(true);

    try {
      const { error: signInError } = await signIn.email({
        email,
        password,
      });

      if (signInError) {
        throw new Error(signInError.message || "Invalid email or password");
      }

      router.push(resolveAuthCallbackUrl());
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen">
      <div className="hidden lg:flex lg:w-1/2 bg-[var(--color-accent)] items-center justify-center p-12">
        <div className="text-center text-white">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/20 mx-auto mb-6">
            <span className="text-3xl font-bold">E</span>
          </div>
          <h1 className="text-3xl font-bold mb-3">ESIray</h1>
          <p className="text-lg text-white/80">Email infrastructure, AI, and automation</p>
          <p className="text-sm text-white/60 mt-2">
            One account for the dashboard and the REST API — compose, send, and schedule in one
            place.
          </p>
        </div>
      </div>

      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="lg:hidden flex items-center gap-3 mb-8">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-accent)] text-white font-bold">
              E
            </div>
            <span className="text-xl font-bold text-gray-900">ESIray</span>
          </div>

          <h2 className="text-2xl font-bold text-gray-900 mb-1">Welcome back</h2>
          <p className="text-sm text-gray-500 mb-6">Sign in to your account to continue.</p>

          {error && (
            <Alert variant="error" className="mb-4">
              {error}
            </Alert>
          )}

          {googleSignInAvailable && (
            <>
              <GoogleSignInButton onError={setError} />

              <div className="my-6 flex items-center gap-3">
                <span className="h-px flex-1 bg-gray-200" aria-hidden="true" />
                <span className="text-xs font-medium uppercase tracking-wide text-gray-400">
                  or
                </span>
                <span className="h-px flex-1 bg-gray-200" aria-hidden="true" />
              </div>
            </>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="Email"
              type="email"
              icon="fa-envelope"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
            />
            <Input
              label="Password"
              type="password"
              icon="fa-lock"
              placeholder="Enter your password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
            <Button type="submit" loading={loading} className="w-full" size="lg">
              Sign In
            </Button>
            <div className="text-right">
              <Link
                href="/forgot-password"
                prefetch={false}
                className="text-sm font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-dark)]"
              >
                Forgot password?
              </Link>
            </div>
          </form>

          {!passwordResetAvailable && (
            <div className="mt-4">
              <PasswordResetUnavailable reason={passwordResetReason} compact />
            </div>
          )}

          <p className="mt-6 text-center text-sm text-gray-500">
            Don&apos;t have an account?{" "}
            <Link
              href="/signup"
              className="font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-dark)]"
            >
              Sign up
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

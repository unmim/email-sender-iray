"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signUp } from "@/lib/auth-client";
import { resolveAuthCallbackUrl } from "@/lib/auth-redirect";
import { Input, Button, Alert } from "@/components/ui";
import { GoogleSignInButton } from "@/components/auth/GoogleSignInButton";

interface SignupFormProps {
  /** False when this deployment has no Google OAuth credentials configured. */
  googleSignInAvailable: boolean;
}

interface SignUpError {
  code?: string | null;
  message?: string | null;
}

const DUPLICATE_EMAIL_MESSAGE =
  "An account with this email already exists. Sign in instead of creating a new one.";

function describeSignUpError(error: SignUpError): string {
  if (error.code === "USER_ALREADY_EXISTS" || /already exists/i.test(error.message ?? "")) {
    return DUPLICATE_EMAIL_MESSAGE;
  }

  return error.message?.trim() || "Failed to create account";
}

export function SignupForm({ googleSignInAvailable }: SignupFormProps) {
  const router = useRouter();
  const [name, setName] = useState<string>("");
  const [email, setEmail] = useState<string>("");
  const [password, setPassword] = useState<string>("");
  const [confirmPassword, setConfirmPassword] = useState<string>("");
  const [error, setError] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [verificationEmail, setVerificationEmail] = useState<string>("");

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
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
      const { data, error: signUpError } = await signUp.email({
        name,
        email,
        password,
      });

      if (signUpError) {
        throw new Error(describeSignUpError(signUpError));
      }

      if (data && !data.token) {
        setVerificationEmail(email);
        return;
      }

      router.push(resolveAuthCallbackUrl());
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "An error occurred");
    } finally {
      setLoading(false);
    }
  };

  if (verificationEmail) {
    return (
      <div className="flex min-h-screen">
        <div className="hidden lg:flex lg:w-1/2 bg-[var(--color-accent)] items-center justify-center p-12">
          <div className="text-center text-white">
            <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/20 mx-auto mb-6">
              <span className="text-3xl font-bold">E</span>
            </div>
            <h1 className="text-3xl font-bold mb-3">ESIray</h1>
            <p className="text-lg text-white/80">Email infrastructure, AI, and automation</p>
          </div>
        </div>

        <div className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-sm">
            <h2 className="text-2xl font-bold text-gray-900 mb-1">Check your inbox</h2>
            <p className="text-sm text-gray-500 mb-6">
              We sent a verification link to{" "}
              <span className="font-medium">{verificationEmail}</span>. Open it to activate your
              account, then sign in.
            </p>
            <Alert variant="info" className="mb-6">
              The link expires in one hour. If it does not arrive, check your spam folder or sign up
              again to request a new one.
            </Alert>
            <Link
              href="/login"
              className="inline-flex w-full items-center justify-center rounded-lg bg-[var(--color-accent)] px-4 py-2.5 text-sm font-medium text-white hover:bg-[var(--color-accent-dark)]"
            >
              Go to sign in
            </Link>
          </div>
        </div>
      </div>
    );
  }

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
            Compose in the dashboard or send through the API — one account, free plan, no credit
            card.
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

          <h2 className="text-2xl font-bold text-gray-900 mb-1">Create account</h2>
          <p className="text-sm text-gray-500 mb-6">Get started with your free account.</p>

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
              label="Full name"
              icon="fa-user"
              placeholder="John Doe"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoComplete="name"
            />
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
              placeholder="Min. 8 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
            <Input
              label="Confirm password"
              type="password"
              icon="fa-lock"
              placeholder="Repeat your password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={8}
              autoComplete="new-password"
            />
            <Button type="submit" loading={loading} className="w-full" size="lg">
              Create Account
            </Button>
          </form>

          <p className="mt-6 text-center text-sm text-gray-500">
            Already have an account?{" "}
            <Link
              href="/login"
              className="font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-dark)]"
            >
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

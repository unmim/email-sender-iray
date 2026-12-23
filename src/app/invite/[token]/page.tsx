"use client";

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SessionProvider, useAuth } from "@/components/auth/SessionProvider";
import { Button, Card, Alert, LoadingState, Badge } from "@/components/ui";
import {
  getOrganizationInviteByToken,
  acceptOrganizationInvite,
  type PublicOrganizationInvite,
} from "@/actions";

type InviteState =
  | { status: "loading" }
  | { status: "ready"; invite: PublicOrganizationInvite }
  | { status: "invalid" }
  | { status: "expired" }
  | { status: "accepted" }
  | { status: "done" };

function classifyInviteError(message: string): "invalid" | "expired" | "accepted" {
  if (message.includes("expired")) return "expired";
  if (message.includes("already been accepted")) return "accepted";
  return "invalid";
}

export default function InviteAcceptPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const router = useRouter();
  const { user, isPending, isAuthenticated } = useAuth();
  const [state, setState] = useState<InviteState>({ status: "loading" });
  const [accepting, setAccepting] = useState<boolean>(false);
  const [acceptError, setAcceptError] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const invite = (await getOrganizationInviteByToken({
          token,
        })) as PublicOrganizationInvite;
        if (!cancelled) setState({ status: "ready", invite });
      } catch (err: unknown) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "";
        const kind = classifyInviteError(message);
        if (kind === "expired") {
          setState({ status: "expired" });
        } else if (kind === "accepted") {
          setState({ status: "accepted" });
        } else {
          setState({ status: "invalid" });
        }
      }
    };
    load();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleAccept = useCallback(async () => {
    setAcceptError("");
    setAccepting(true);
    try {
      await acceptOrganizationInvite({ token });
      setState({ status: "done" });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "An error occurred";
      const kind = classifyInviteError(message);
      if (kind === "expired") {
        setState({ status: "expired" });
      } else if (kind === "accepted") {
        setState({ status: "accepted" });
      } else {
        setAcceptError(message);
      }
    } finally {
      setAccepting(false);
    }
  }, [token]);

  const loginHref = `/login?callbackUrl=${encodeURIComponent(`/invite/${token}`)}`;
  const signupHref = `/signup?callbackUrl=${encodeURIComponent(`/invite/${token}`)}`;

  return (
    <SessionProvider>
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-6">
        <Card className="w-full max-w-md p-8">
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-accent)] font-bold text-white">
              E
            </div>
            <span className="text-xl font-bold text-gray-900">ESIray</span>
          </div>

          {state.status === "loading" || isPending ? (
            <LoadingState />
          ) : state.status === "invalid" ? (
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-gray-900">Invitation not found</h2>
              <Alert variant="error">
                This invitation link is invalid or has already been used. Ask your organization
                admin for a new invitation.
              </Alert>
              <Link
                href="/login"
                className="block text-center text-sm font-medium text-[var(--color-accent)] hover:underline"
              >
                Go to sign in
              </Link>
            </div>
          ) : state.status === "expired" ? (
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-gray-900">Invitation expired</h2>
              <Alert variant="error">
                This invitation has expired. Ask your organization admin for a new invitation.
              </Alert>
              <Link
                href="/login"
                className="block text-center text-sm font-medium text-[var(--color-accent)] hover:underline"
              >
                Go to sign in
              </Link>
            </div>
          ) : state.status === "done" ? (
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-gray-900">Welcome aboard</h2>
              <Alert variant="success">
                You have joined the organization. You can now access its dashboard.
              </Alert>
              <Button className="w-full" size="lg" onClick={() => router.push("/dashboard")}>
                Go to dashboard
              </Button>
            </div>
          ) : state.status === "accepted" ? (
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-gray-900">Already accepted</h2>
              <Alert variant="info">
                This invitation was already used. Check your dashboard for the organization.
              </Alert>
              <Button className="w-full" size="lg" onClick={() => router.push("/dashboard")}>
                Go to dashboard
              </Button>
            </div>
          ) : !isAuthenticated ? (
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-gray-900">
                You&apos;re invited to join {state.invite.organizationName}
              </h2>
              <p className="text-sm text-gray-500">
                {state.invite.email} was invited as{" "}
                <Badge color={state.invite.role === "admin" ? "indigo" : "gray"}>
                  {state.invite.role}
                </Badge>
              </p>
              <Alert variant="info">
                Log in or create an account with {state.invite.email} to accept this invitation.
              </Alert>
              <div className="space-y-2">
                <Button className="w-full" size="lg" onClick={() => router.push(loginHref)}>
                  Log in to accept
                </Button>
                <Button
                  variant="secondary"
                  className="w-full"
                  size="lg"
                  onClick={() => router.push(signupHref)}
                >
                  Sign up to accept
                </Button>
              </div>
            </div>
          ) : (user?.email as string | undefined)?.toLowerCase() !==
            state.invite.email.toLowerCase() ? (
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-gray-900">
                Invitation for {state.invite.email}
              </h2>
              <Alert variant="error">
                You are signed in as {String(user?.email ?? "another account")}, but this invitation
                was sent to {state.invite.email}. Sign in with the invited address to accept it.
              </Alert>
              <Button
                variant="secondary"
                className="w-full"
                size="lg"
                onClick={() => router.push("/dashboard/settings")}
              >
                Go to account settings
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <h2 className="text-xl font-bold text-gray-900">
                Join {state.invite.organizationName}
              </h2>
              <p className="text-sm text-gray-500">
                You ({state.invite.email}) were invited as{" "}
                <Badge color={state.invite.role === "admin" ? "indigo" : "gray"}>
                  {state.invite.role}
                </Badge>
              </p>
              {acceptError && <Alert variant="error">{acceptError}</Alert>}
              <Button onClick={handleAccept} loading={accepting} className="w-full" size="lg">
                Accept invitation
              </Button>
            </div>
          )}
        </Card>
      </div>
    </SessionProvider>
  );
}

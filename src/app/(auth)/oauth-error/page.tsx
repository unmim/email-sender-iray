"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Alert, LoadingState } from "@/components/ui";
import { AuthPanel } from "@/components/auth/AuthPanel";
import { describeOAuthError } from "@/lib/auth-messages";

const LINK_STYLES = "font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-dark)]";

function OAuthErrorContent() {
  const searchParams = useSearchParams();
  const message = describeOAuthError(searchParams.get("error"));
  const isLinkFlow = searchParams.get("flow") === "link";

  return (
    <AuthPanel
      title={isLinkFlow ? "Google could not be connected" : "Google sign-in failed"}
      subtitle="Your account was not changed."
      footer={
        <Link href={isLinkFlow ? "/dashboard/settings" : "/login"} className={LINK_STYLES}>
          {isLinkFlow ? "Back to settings" : "Back to sign in"}
        </Link>
      }
    >
      <Alert variant="error">{message}</Alert>
      {!isLinkFlow && (
        <p className="mt-4 text-sm text-gray-500">
          You can still sign in with the email address and password for this account.
        </p>
      )}
    </AuthPanel>
  );
}

export default function OAuthErrorPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <OAuthErrorContent />
    </Suspense>
  );
}

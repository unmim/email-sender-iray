"use client";

import { useState } from "react";
import { signIn } from "@/lib/auth-client";
import { resolveAuthCallbackUrl } from "@/lib/auth-redirect";
import { describeOAuthError, DEFAULT_OAUTH_ERROR_MESSAGE } from "@/lib/auth-messages";
import { Button } from "@/components/ui";

interface GoogleSignInButtonProps {
  onError: (message: string) => void;
}

interface SocialSignInError {
  code?: string | null;
  message?: string | null;
}

export function GoogleSignInButton({ onError }: GoogleSignInButtonProps) {
  const [loading, setLoading] = useState<boolean>(false);

  const handleClick = async () => {
    setLoading(true);
    try {
      const { error } = (await signIn.social({
        provider: "google",
        callbackURL: resolveAuthCallbackUrl(),
        errorCallbackURL: "/oauth-error",
      })) as { error?: SocialSignInError | null };

      if (error) {
        onError(
          error.code
            ? describeOAuthError(error.code)
            : (error.message ?? DEFAULT_OAUTH_ERROR_MESSAGE),
        );
      }
    } catch {
      onError(DEFAULT_OAUTH_ERROR_MESSAGE);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Button
      type="button"
      variant="secondary"
      size="lg"
      className="w-full"
      onClick={handleClick}
      loading={loading}
    >
      <i className="fa-brands fa-google" aria-hidden="true" />
      Continue with Google
    </Button>
  );
}

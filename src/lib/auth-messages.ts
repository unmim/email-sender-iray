const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  account_not_linked:
    "An ESIray account already uses this email address with a password. Sign in with your password, then connect Google from Dashboard → Settings → Security.",
  account_already_linked_to_different_user:
    "This Google account is already connected to a different ESIray user.",
  email_not_verified:
    "Google did not confirm this email address as verified, so sign-in was rejected.",
  email_does_not_match:
    "The Google account email address does not match your ESIray account, so it was not connected.",
  unable_to_link_account:
    "Google could not be connected to your account. Open Dashboard → Settings → Security and try again.",
  access_denied: "Google sign-in was cancelled.",
  state_not_found: "The Google sign-in attempt expired. Please try again.",
  invalid_code: "The Google sign-in attempt expired. Please try again.",
  oauth_provider_not_found: "Google sign-in is not configured on this deployment.",
  provider_not_found: "Google sign-in is not configured on this deployment.",
  no_code: "Google did not return an authorization code. Please try again.",
  issuer_mismatch: "Google returned an unexpected identity issuer, so sign-in was rejected.",
  nonce_binding_missing: "The Google sign-in attempt could not be verified. Please try again.",
  unable_to_get_user_info: "Google did not return your profile. Please try again.",
  email_not_found: "Google did not return an email address for this account.",
};

export const DEFAULT_OAUTH_ERROR_MESSAGE =
  "Google sign-in could not be completed. Please try again.";

export function describeOAuthError(code: string | null | undefined): string {
  if (!code) return DEFAULT_OAUTH_ERROR_MESSAGE;
  return OAUTH_ERROR_MESSAGES[code] ?? DEFAULT_OAUTH_ERROR_MESSAGE;
}

export function isKnownOAuthError(code: string | null | undefined): boolean {
  return Boolean(code && code in OAUTH_ERROR_MESSAGES);
}

import { readServerEnv } from "./server-env";

/**
 * True only when both Google OAuth credentials are configured. Mirrors
 * `resolveGoogleProvider()` in `auth.ts`: a half-configured provider is
 * disabled there, so the auth pages must not offer a button that cannot work.
 */
export function isGoogleSignInConfigured(): boolean {
  return Boolean(readServerEnv("GOOGLE_CLIENT_ID") && readServerEnv("GOOGLE_CLIENT_SECRET"));
}

export const DEFAULT_AUTH_CALLBACK_URL = "/dashboard";

export function resolveAuthCallbackUrl(): string {
  if (typeof window === "undefined") return DEFAULT_AUTH_CALLBACK_URL;

  const next = new URLSearchParams(window.location.search).get("callbackUrl");
  if (next && next.startsWith("/") && !next.startsWith("//")) return next;
  return DEFAULT_AUTH_CALLBACK_URL;
}

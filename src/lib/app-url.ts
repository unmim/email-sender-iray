import { readServerEnv } from "./server-env";

function readOrigin(): string | null {
  const configured = readServerEnv("BETTER_AUTH_URL") ?? readServerEnv("NEXT_PUBLIC_APP_URL");
  const candidate = configured?.trim();
  if (!candidate) return null;
  try {
    return new URL(candidate).origin;
  } catch {
    return null;
  }
}

export function getAppOrigin(): string | null {
  return readOrigin();
}

export function buildAppUrl(path: string): string | null {
  const origin = readOrigin();
  if (!origin) return null;
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${origin}${normalized}`;
}

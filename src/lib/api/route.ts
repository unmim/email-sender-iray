import { NextResponse } from "next/server";
import { verifyApiKey, requireScope } from "@/lib/api-keys";
import type { VerifiedApiKey } from "@/lib/api-keys";
import { checkRateLimit } from "@/lib/rate-limit";
import { AuthenticationError, AuthorizationError, DomainError } from "@/domain/errors";
import { logError } from "@/lib/logging";

export async function authenticateApiRequest(
  request: Request,
  requiredScopes: readonly string[],
): Promise<VerifiedApiKey> {
  const verifiedKey = await verifyApiKey(request.headers.get("authorization"));
  for (const scope of requiredScopes) {
    requireScope(verifiedKey, scope);
  }
  return verifiedKey;
}

export async function rateLimitResponse(verifiedKey: VerifiedApiKey): Promise<NextResponse | null> {
  const rateLimit = await checkRateLimit(verifiedKey.apiKeyId);
  if (rateLimit.allowed) return null;

  return NextResponse.json(
    {
      error: `Rate limit exceeded (${rateLimit.limit} requests per minute)`,
      code: "RATE_LIMITED",
      retry_after_seconds: rateLimit.retryAfterSeconds,
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(rateLimit.retryAfterSeconds),
        "X-RateLimit-Limit": String(rateLimit.limit),
        "X-RateLimit-Remaining": String(rateLimit.remaining),
      },
    },
  );
}

export function apiErrorResponse(error: unknown, logLabel: string): NextResponse {
  if (error instanceof AuthenticationError) {
    return NextResponse.json(
      { error: "Invalid or revoked API key", code: "AUTHENTICATION_ERROR" },
      { status: 401 },
    );
  }

  if (error instanceof AuthorizationError) {
    return NextResponse.json({ error: error.message, code: "FORBIDDEN" }, { status: 403 });
  }

  if (error instanceof DomainError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.statusCode },
    );
  }

  logError("api.unexpected_error", error, { route: logLabel });
  return NextResponse.json(
    { error: "Internal server error", code: "INTERNAL_ERROR" },
    { status: 500 },
  );
}

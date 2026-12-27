import { headers } from "next/headers";

/**
 * The request context attached to an audit entry.
 *
 * `cf-connecting-ip` is the address Cloudflare sets on requests it fronts;
 * `x-forwarded-for` is the fallback for local development behind another
 * proxy. Both are best-effort: an audit entry is still written when the
 * request context cannot be resolved.
 */
export interface RequestContext {
  ipAddress: string | null;
  userAgent: string | null;
}

export async function resolveRequestContext(): Promise<RequestContext> {
  try {
    const requestHeaders = await headers();
    const forwardedFor = requestHeaders.get("x-forwarded-for");
    const ipAddress =
      requestHeaders.get("cf-connecting-ip") ?? forwardedFor?.split(",")[0]?.trim() ?? null;
    return {
      ipAddress,
      userAgent: requestHeaders.get("user-agent"),
    };
  } catch {
    return { ipAddress: null, userAgent: null };
  }
}

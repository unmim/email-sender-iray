import { getDb } from "@/lib/db/db";
import { recordPlatformAudit, type PlatformAuditEvent } from "@/lib/platform-audit";
import { resolveRequestContext } from "./request-context";

export type { PlatformAuditEvent };

/**
 * Records a platform-scoped audit entry.
 *
 * Best-effort, like the organization-scoped writer: a failed audit write is
 * logged but never fails the operation it describes. The metadata must never
 * contain a token, a password or any other secret.
 */
export async function recordPlatformAuditEvent(event: PlatformAuditEvent): Promise<void> {
  try {
    const context = await resolveRequestContext();
    await recordPlatformAudit(getDb(), {
      ...event,
      ipAddress: event.ipAddress ?? context.ipAddress,
      userAgent: event.userAgent ?? context.userAgent,
    });
  } catch (error) {
    console.warn(
      `[audit] failed to record platform action '${event.action}':`,
      error instanceof Error ? error.message : error,
    );
  }
}

/**
 * Platform-level audit trail.
 *
 * The organization-scoped `audit_logs` table requires an `organization_id`.
 * Platform operations — such as issuing an operator-assisted password
 * recovery link — are not scoped to a single organization, and the account
 * being recovered may not even have one. This writer records those actions in
 * `platform_audit_logs` instead.
 *
 * Metadata only: a token, a password or any other secret must never be
 * written here. The writer is jobs-safe (no React, no Next.js imports) and
 * takes the database client as an argument so it can be reused by the app and
 * by a Worker entry point.
 */

import { platformAuditLogs } from "./db/schema";
import type { PlatformAuditLog } from "./db/schema";
import type { D1Db } from "./db/d1-client";

export interface PlatformAuditEvent {
  actorType: "user" | "system";
  actorUserId?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export async function recordPlatformAudit(
  db: D1Db,
  event: PlatformAuditEvent,
): Promise<PlatformAuditLog> {
  const [result] = await db
    .insert(platformAuditLogs)
    .values({
      actorType: event.actorType,
      actorUserId: event.actorUserId ?? null,
      action: event.action,
      targetType: event.targetType ?? null,
      targetId: event.targetId ?? null,
      metadata: JSON.stringify(event.metadata ?? {}),
      ipAddress: event.ipAddress ?? null,
      userAgent: event.userAgent ?? null,
    })
    .returning();

  if (!result) {
    throw new Error("Failed to create platform audit log");
  }

  return result;
}

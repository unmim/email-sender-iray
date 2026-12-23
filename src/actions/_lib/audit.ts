import { createAuditLogInternal } from "@/lib/services/db";
import { resolveRequestContext } from "./request-context";

export interface AuditEvent {
  organizationId: string;
  actorUserId: string;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
}

export async function recordAudit(event: AuditEvent): Promise<void> {
  try {
    const context = await resolveRequestContext();
    await createAuditLogInternal({
      organizationId: event.organizationId,
      actorType: "user",
      actorUserId: event.actorUserId,
      action: event.action,
      targetType: event.targetType ?? null,
      targetId: event.targetId ?? null,
      metadata: event.metadata,
      ipAddress: context.ipAddress,
      userAgent: context.userAgent,
    });
  } catch (error) {
    console.warn(
      `[audit] failed to record action '${event.action}':`,
      error instanceof Error ? error.message : error,
    );
  }
}

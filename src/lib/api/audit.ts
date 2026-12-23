import { createAuditLogInternal } from "@/lib/services/db";

export async function recordApiAudit(input: {
  organizationId: string;
  apiKeyId: string;
  action: string;
  targetType?: string;
  targetId?: string;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  userAgent?: string | null;
}): Promise<void> {
  try {
    await createAuditLogInternal({
      organizationId: input.organizationId,
      actorType: "api_key",
      actorApiKeyId: input.apiKeyId,
      action: input.action,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      metadata: input.metadata,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    });
  } catch (error) {
    console.warn(
      `[audit] failed to record action '${input.action}':`,
      error instanceof Error ? error.message : error,
    );
  }
}

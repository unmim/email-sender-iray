"use server";

import { getDb } from "@/lib/db/db";
import { auditLogs } from "@/lib/db/schema";
import type { AuditLog } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  parseJson,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
} from "../_lib";
import { eq, and, desc } from "drizzle-orm";
import { AuditActorType } from "@/lib/db/schema";
import { assertAuditLogAccess } from "@/lib/plan-limits";
import { buildActionContainsFilter } from "./filter";

interface GetAuditLogInput {
  id?: string;
  organizationId?: string;
}

export type SerializedAuditLog = Omit<AuditLog, "metadata"> & {
  metadata: Record<string, unknown>;
};

export async function getAuditLog({
  id,
  organizationId,
}: GetAuditLogInput): Promise<SerializedAuditLog | SerializedAuditLog[]> {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select({
        id: auditLogs.id,
        organizationId: auditLogs.organizationId,
        actorType: auditLogs.actorType,
        actorUserId: auditLogs.actorUserId,
        actorApiKeyId: auditLogs.actorApiKeyId,
        action: auditLogs.action,
        targetType: auditLogs.targetType,
        targetId: auditLogs.targetId,
        metadata: auditLogs.metadata,
        ipAddress: auditLogs.ipAddress,
        userAgent: auditLogs.userAgent,
        createdAt: auditLogs.createdAt,
      })
      .from(auditLogs)
      .where(eq(auditLogs.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Audit log not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Audit log");
    await assertAuditLogAccess(result.organizationId);

    return serialize({
      ...result,
      metadata: parseJson(result.metadata, {} as Record<string, unknown>),
    });
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);
  await assertAuditLogAccess(organizationId);

  const results = await db
    .select({
      id: auditLogs.id,
      organizationId: auditLogs.organizationId,
      actorType: auditLogs.actorType,
      actorUserId: auditLogs.actorUserId,
      actorApiKeyId: auditLogs.actorApiKeyId,
      action: auditLogs.action,
      targetType: auditLogs.targetType,
      targetId: auditLogs.targetId,
      metadata: auditLogs.metadata,
      ipAddress: auditLogs.ipAddress,
      userAgent: auditLogs.userAgent,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(eq(auditLogs.organizationId, organizationId))
    .orderBy(desc(auditLogs.createdAt))
    .limit(100);

  return serialize(
    results.map((r) => ({
      ...r,
      metadata: parseJson(r.metadata, {} as Record<string, unknown>),
    })),
  );
}

interface ListAuditLogsInput {
  organizationId: string;
  actorType?: AuditActorType;
  action?: string;
  targetType?: string;
  limit?: number;
  offset?: number;
}

export async function listAuditLogs({
  organizationId,
  actorType,
  action,
  targetType,
  limit = 50,
  offset = 0,
}: ListAuditLogsInput): Promise<SerializedAuditLog[]> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);
  await assertAuditLogAccess(organizationId);

  const conditions = [eq(auditLogs.organizationId, organizationId)];
  if (actorType) conditions.push(eq(auditLogs.actorType, actorType));
  if (action) conditions.push(buildActionContainsFilter(action));
  if (targetType) conditions.push(eq(auditLogs.targetType, targetType));

  const results = await db
    .select({
      id: auditLogs.id,
      organizationId: auditLogs.organizationId,
      actorType: auditLogs.actorType,
      actorUserId: auditLogs.actorUserId,
      actorApiKeyId: auditLogs.actorApiKeyId,
      action: auditLogs.action,
      targetType: auditLogs.targetType,
      targetId: auditLogs.targetId,
      metadata: auditLogs.metadata,
      ipAddress: auditLogs.ipAddress,
      userAgent: auditLogs.userAgent,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .where(and(...conditions))
    .orderBy(desc(auditLogs.createdAt))
    .limit(limit)
    .offset(offset);

  return serialize(
    results.map((r) => ({
      ...r,
      metadata: parseJson(r.metadata, {} as Record<string, unknown>),
    })),
  );
}

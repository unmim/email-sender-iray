"use server";

import { getDb } from "@/lib/db/db";
import { adminPasswordResets, user } from "@/lib/db/schema";
import { ActionError, requireAdmin, serialize } from "../_lib";
import { desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

export type AdminPasswordResetStatus = "active" | "used" | "revoked" | "expired";

export interface AdminPasswordResetRow extends Record<string, unknown> {
  id: string;
  email: string;
  issuedByEmail: string | null;
  reason: string | null;
  createdAt: string;
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  status: AdminPasswordResetStatus;
}

const MAX_LIMIT = 100;

function statusOf(row: {
  usedAt: string | null;
  revokedAt: string | null;
  expiresAt: string;
}): AdminPasswordResetStatus {
  if (row.usedAt) return "used";
  if (row.revokedAt) return "revoked";
  if (new Date(row.expiresAt).getTime() <= Date.now()) return "expired";
  return "active";
}

/**
 * Lists the most recent operator-issued recovery links (platform admin only).
 *
 * Only metadata is listed — never a token. This is the operator's view of
 * what was issued, whether it was used, and when it expired.
 */
export async function listAdminPasswordResets(limit = 25): Promise<AdminPasswordResetRow[]> {
  await requireAdmin();

  const boundedLimit = Math.min(Math.max(limit, 1), MAX_LIMIT);
  const issuer = alias(user, "password_reset_issuer");

  const rows = await getDb()
    .select({
      id: adminPasswordResets.id,
      email: user.email,
      issuedByEmail: issuer.email,
      reason: adminPasswordResets.reason,
      createdAt: adminPasswordResets.createdAt,
      expiresAt: adminPasswordResets.expiresAt,
      usedAt: adminPasswordResets.usedAt,
      revokedAt: adminPasswordResets.revokedAt,
    })
    .from(adminPasswordResets)
    .innerJoin(user, eq(adminPasswordResets.userId, user.id))
    .leftJoin(issuer, eq(adminPasswordResets.issuedByUserId, issuer.id))
    .orderBy(desc(adminPasswordResets.createdAt))
    .limit(boundedLimit);

  return serialize(
    rows.map((row) => ({
      id: row.id,
      email: row.email,
      issuedByEmail: row.issuedByEmail ?? null,
      reason: row.reason ?? null,
      createdAt: row.createdAt,
      expiresAt: row.expiresAt,
      usedAt: row.usedAt ?? null,
      revokedAt: row.revokedAt ?? null,
      status: statusOf(row),
    })),
  );
}

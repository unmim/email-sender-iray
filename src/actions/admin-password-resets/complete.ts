"use server";

import { getDb } from "@/lib/db/db";
import { ActionError, serialize } from "../_lib";
import { recordPlatformAuditEvent } from "../_lib/platform-audit";
import { consumeAdminPasswordReset } from "@/lib/admin-password-resets";
import { DomainError } from "@/domain/errors";

interface CompleteAdminPasswordResetInput {
  token: string;
  newPassword: string;
}

export interface CompletedAdminPasswordReset {
  email: string;
}

/**
 * Consumes an operator-issued recovery link and sets a new password.
 *
 * The link is the proof of account control: the operator delivered it to the
 * address on file out of band. The token is claimed with a conditional update
 * before the password is written, so it works exactly once, and every session
 * of the account is revoked.
 */
export async function completeAdminPasswordReset({
  token,
  newPassword,
}: CompleteAdminPasswordResetInput): Promise<CompletedAdminPasswordReset> {
  const db = getDb();

  let result;
  try {
    result = await consumeAdminPasswordReset(db, { token, newPassword });
  } catch (error: unknown) {
    if (error instanceof DomainError) {
      throw new ActionError(error.message, error.code, error.statusCode);
    }
    throw error;
  }

  await recordPlatformAuditEvent({
    actorType: "user",
    action: "admin.password_reset_completed",
    targetType: "user",
    targetId: result.userId,
    metadata: {
      email: result.email,
    },
  });

  return serialize({ email: result.email });
}

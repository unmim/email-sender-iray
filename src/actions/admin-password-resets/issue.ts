"use server";

import { getDb } from "@/lib/db/db";
import { ActionError, requireAdmin, serialize } from "../_lib";
import { recordPlatformAuditEvent } from "../_lib/platform-audit";
import {
  ADMIN_PASSWORD_RESET_PATH,
  ADMIN_PASSWORD_RESET_TTL_SECONDS,
  createAdminPasswordReset,
} from "@/lib/admin-password-resets";
import { getAppOrigin } from "@/lib/app-url";
import { DomainError } from "@/domain/errors";

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const MAX_REASON_LENGTH = 500;

interface IssueAdminPasswordResetInput {
  email: string;
  /** How the requester's ownership of the address was verified. Required. */
  reason: string;
}

export interface IssuedAdminPasswordReset {
  email: string;
  /** The one-time recovery link. Shown once and never stored in clear text. */
  url: string;
  expiresAt: string;
  expiresInMinutes: number;
}

/**
 * Issues an operator-assisted password recovery link (platform admin only).
 *
 * The link proves control of the account only because the operator delivers
 * it to the address on file after verifying the requester out of band — ESIray
 * never sends it by itself. The raw link is returned exactly once; only its
 * SHA-256 hash is persisted. Every session of the target user is revoked and
 * every earlier live link for that user is invalidated.
 */
export async function issueAdminPasswordReset({
  email,
  reason,
}: IssueAdminPasswordResetInput): Promise<IssuedAdminPasswordReset> {
  const session = await requireAdmin();

  const normalizedEmail = email.trim().toLowerCase();
  if (!normalizedEmail || !EMAIL_PATTERN.test(normalizedEmail)) {
    throw new ActionError("A valid email address is required", "VALIDATION_ERROR", 400);
  }

  const trimmedReason = reason.trim();
  if (!trimmedReason) {
    throw new ActionError(
      "A verification note is required — record how you confirmed the requester owns this address.",
      "VALIDATION_ERROR",
      400,
    );
  }
  if (trimmedReason.length > MAX_REASON_LENGTH) {
    throw new ActionError(
      `The verification note must be ${MAX_REASON_LENGTH} characters or fewer`,
      "VALIDATION_ERROR",
      400,
    );
  }

  const origin = getAppOrigin();
  if (!origin) {
    throw new ActionError(
      "The application URL is not configured, so a recovery link cannot be built. Set BETTER_AUTH_URL.",
      "VALIDATION_ERROR",
      400,
    );
  }

  const db = getDb();

  let result;
  try {
    result = await createAdminPasswordReset(db, {
      email: normalizedEmail,
      actorUserId: session.user.id,
      reason: trimmedReason,
    });
  } catch (error: unknown) {
    if (error instanceof DomainError) {
      throw new ActionError(error.message, error.code, error.statusCode);
    }
    throw error;
  }

  const url = `${origin}${ADMIN_PASSWORD_RESET_PATH}?token=${result.token}`;

  await recordPlatformAuditEvent({
    actorType: "user",
    actorUserId: session.user.id,
    action: "admin.password_reset_issued",
    targetType: "user",
    targetId: result.userId,
    metadata: {
      email: result.email,
      expiresAt: result.expiresAt,
    },
  });

  return serialize({
    email: result.email,
    url,
    expiresAt: result.expiresAt,
    expiresInMinutes: Math.round(ADMIN_PASSWORD_RESET_TTL_SECONDS / 60),
  });
}

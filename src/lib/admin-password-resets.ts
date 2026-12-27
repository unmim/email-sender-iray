/**
 * Operator-issued password recovery links.
 *
 * A platform administrator can issue a single-use recovery link for a user
 * who cannot receive transactional email. Only the SHA-256 hash of the token
 * is stored, the token itself is returned to the operator exactly once, and
 * it never reaches a log, an audit entry or a notification.
 *
 * Issuing a link revokes every earlier live link for that user and signs that
 * user out everywhere. Consuming a link claims the token with a conditional
 * update (so a link works exactly once), writes the new password and signs
 * the user out everywhere again.
 *
 * The link proves control of the account only because the operator delivers
 * it to the address on file, after verifying the requester out of band.
 * ESIray never sends it by itself.
 *
 * This module is jobs-safe: no React, no Next.js imports, relative paths only.
 */

import { hashPassword } from "better-auth/crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { account, adminPasswordResets, session, user } from "./db/schema";
import type { D1Db } from "./db/d1-client";
import { randomHex, sha256Hex } from "./crypto";
import { ConflictError, ValidationError } from "../domain/errors";

export const ADMIN_PASSWORD_RESET_TTL_SECONDS = 30 * 60;
export const ADMIN_PASSWORD_RESET_TOKEN_BYTES = 32;
export const ADMIN_PASSWORD_RESET_PATH = "/reset-password/support";
export const MIN_NEW_PASSWORD_LENGTH = 8;
export const MAX_NEW_PASSWORD_LENGTH = 128;

const CREDENTIAL_PROVIDER_ID = "credential";
const CREDENTIAL_ISSUER = "local:credential";
const TOKEN_PATTERN = /^[0-9a-f]{64}$/;
const INVALID_LINK_MESSAGE = "This recovery link is invalid or has expired.";

export interface CreateAdminPasswordResetInput {
  email: string;
  actorUserId: string;
  reason: string | null;
  now?: Date;
}

export interface CreatedAdminPasswordReset {
  userId: string;
  email: string;
  token: string;
  expiresAt: string;
}

export interface ConsumeAdminPasswordResetInput {
  token: string;
  newPassword: string;
  now?: Date;
}

export interface ConsumedAdminPasswordReset {
  userId: string;
  email: string;
}

/**
 * Issues a recovery link for the account with this email address.
 *
 * The raw token is returned to the caller and nowhere else: only its hash is
 * persisted. Every earlier live link for the same user is revoked, and the
 * user's sessions are revoked so a stolen session cannot outlive the reset.
 */
export async function createAdminPasswordReset(
  db: D1Db,
  input: CreateAdminPasswordResetInput,
): Promise<CreatedAdminPasswordReset> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const email = input.email.trim().toLowerCase();

  const [target] = await db
    .select({ id: user.id, email: user.email })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);

  if (!target) {
    throw new ValidationError("No account exists for that email address.");
  }

  const token = randomHex(ADMIN_PASSWORD_RESET_TOKEN_BYTES);
  const tokenHash = await sha256Hex(token);
  const expiresAt = new Date(now.getTime() + ADMIN_PASSWORD_RESET_TTL_SECONDS * 1000).toISOString();

  await db.batch([
    db
      .update(adminPasswordResets)
      .set({ revokedAt: nowIso })
      .where(
        and(
          eq(adminPasswordResets.userId, target.id),
          isNull(adminPasswordResets.usedAt),
          isNull(adminPasswordResets.revokedAt),
        ),
      ),
    db.insert(adminPasswordResets).values({
      userId: target.id,
      tokenHash,
      expiresAt,
      issuedByUserId: input.actorUserId,
      reason: input.reason,
      createdAt: nowIso,
    }),
    db.delete(session).where(eq(session.userId, target.id)),
  ]);

  return { userId: target.id, email: target.email, token, expiresAt };
}

/**
 * Consumes a recovery link and sets a new password for the account it
 * belongs to.
 *
 * The token is claimed with a conditional update before the password is
 * written, so two concurrent uses of the same link cannot both succeed: the
 * second one finds the token already claimed and is rejected. If the write
 * itself fails the token stays consumed — the account keeps its previous
 * password and the operator issues a fresh link, which is the safe direction.
 */
export async function consumeAdminPasswordReset(
  db: D1Db,
  input: ConsumeAdminPasswordResetInput,
): Promise<ConsumedAdminPasswordReset> {
  const now = input.now ?? new Date();
  const nowIso = now.toISOString();
  const token = input.token.trim().toLowerCase();

  if (!TOKEN_PATTERN.test(token)) {
    throw new ValidationError(INVALID_LINK_MESSAGE);
  }

  if (input.newPassword.length < MIN_NEW_PASSWORD_LENGTH) {
    throw new ValidationError(
      `Password must be at least ${MIN_NEW_PASSWORD_LENGTH} characters long.`,
    );
  }

  if (input.newPassword.length > MAX_NEW_PASSWORD_LENGTH) {
    throw new ValidationError(
      `Password must be at most ${MAX_NEW_PASSWORD_LENGTH} characters long.`,
    );
  }

  const tokenHash = await sha256Hex(token);

  const [row] = await db
    .select({
      id: adminPasswordResets.id,
      userId: adminPasswordResets.userId,
      email: user.email,
    })
    .from(adminPasswordResets)
    .innerJoin(user, eq(adminPasswordResets.userId, user.id))
    .where(eq(adminPasswordResets.tokenHash, tokenHash))
    .limit(1);

  if (!row) {
    throw new ValidationError(INVALID_LINK_MESSAGE);
  }

  const [claimed] = await db
    .update(adminPasswordResets)
    .set({ usedAt: nowIso })
    .where(
      and(
        eq(adminPasswordResets.id, row.id),
        isNull(adminPasswordResets.usedAt),
        isNull(adminPasswordResets.revokedAt),
        gt(adminPasswordResets.expiresAt, nowIso),
      ),
    )
    .returning({ id: adminPasswordResets.id });

  if (!claimed) {
    throw new ConflictError(INVALID_LINK_MESSAGE);
  }

  const hashedPassword = await hashPassword(input.newPassword);

  const [credential] = await db
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, row.userId),
        eq(account.providerId, CREDENTIAL_PROVIDER_ID),
        eq(account.issuer, CREDENTIAL_ISSUER),
        eq(account.accountId, row.userId),
      ),
    )
    .limit(1);

  const passwordWrite = credential
    ? db
        .update(account)
        .set({ password: hashedPassword, updatedAt: nowIso })
        .where(eq(account.id, credential.id))
    : db.insert(account).values({
        // `account.id` is Better Auth managed and has no schema default.
        id: crypto.randomUUID(),
        issuer: CREDENTIAL_ISSUER,
        accountId: row.userId,
        providerId: CREDENTIAL_PROVIDER_ID,
        userId: row.userId,
        password: hashedPassword,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

  await db.batch([passwordWrite, db.delete(session).where(eq(session.userId, row.userId))]);

  return { userId: row.userId, email: row.email };
}

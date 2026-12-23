/**
 * Shared domain types used across the application.
 *
 * These are NOT database row types — they are intentional domain representations.
 * Database rows are mapped to these types at the repository boundary.
 */

import type {
  MessageStatus,
  AttemptStatus,
  ProviderEventType,
  ProviderHealthStatus,
  RoutingMatchType,
  SubscriptionStatus,
  PaddleEventStatus,
  DomainVerificationStatus,
  ApiKeyEnvironment,
  AuditActorType,
  SuppressionReason,
} from "@/lib/db/schema";

// ── Session / Auth ──────────────────────────────────────────────

export interface AuthSession {
  user: AuthUser;
  session: AuthSessionData;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  role: string;
  banned: boolean;
  banReason: string | null;
  banExpires: Date | string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface AuthSessionData {
  id: string;
  expiresAt: Date | string;
  token: string;
  createdAt: Date | string;
  updatedAt: Date | string;
  ipAddress: string | null;
  userAgent: string | null;
  userId: string;
}

// ── Organization ────────────────────────────────────────────────

export interface OrganizationMembership {
  id: string;
  organizationId: string;
  userId: string;
  role: string;
}

// ── Pagination ──────────────────────────────────────────────────

export interface PaginationParams {
  limit?: number;
  offset?: number;
}

export interface PaginatedResult<T> {
  data: T[];
  total: number;
  limit: number;
  offset: number;
}

// ── API result wrapper ──────────────────────────────────────────

export type ActionResult<T> =
  { success: true; data: T } | { success: false; error: { code: string; message: string } };

// ── JSON-serialized fields ──────────────────────────────────────

/** Fields that are stored as JSON strings in SQLite TEXT columns. */
export type JsonStored<T> = T extends string ? T : string;

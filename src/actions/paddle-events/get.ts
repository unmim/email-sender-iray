"use server";

import { getDb } from "@/lib/db/db";
import { paddleEvents } from "@/lib/db/schema";
import type { PaddleEvent } from "@/lib/db/schema";
import {
  ActionError,
  serialize,
  verifyOrgMembership,
  verifyOrgMembershipOrNotFound,
  getAuthenticatedSession,
} from "../_lib";
import { eq, and, desc } from "drizzle-orm";

interface GetPaddleEventInput {
  id?: string;
  organizationId?: string;
}

export async function getPaddleEvent({
  id,
  organizationId,
}: GetPaddleEventInput): Promise<PaddleEvent | PaddleEvent[]> {
  const db = getDb();
  if (id) {
    await getAuthenticatedSession();

    const [result] = await db.select().from(paddleEvents).where(eq(paddleEvents.id, id)).limit(1);

    if (!result || !result.organizationId) {
      throw new ActionError("Paddle event not found", "NOT_FOUND", 404);
    }

    await verifyOrgMembershipOrNotFound(result.organizationId, "Paddle event");

    return serialize(result);
  }

  if (!organizationId) {
    throw new ActionError("Either id or organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const results = await db
    .select()
    .from(paddleEvents)
    .where(eq(paddleEvents.organizationId, organizationId))
    .orderBy(desc(paddleEvents.receivedAt));

  return serialize(results);
}

interface ListPaddleEventsInput {
  organizationId: string;
  eventType?: string;
  limit?: number;
  offset?: number;
}

export async function listPaddleEvents({
  organizationId,
  eventType,
  limit = 50,
  offset = 0,
}: ListPaddleEventsInput): Promise<PaddleEvent[]> {
  const db = getDb();
  if (!organizationId) {
    throw new ActionError("organizationId is required", "VALIDATION_ERROR", 400);
  }

  await verifyOrgMembership(organizationId);

  const conditions = [eq(paddleEvents.organizationId, organizationId)];
  if (eventType) conditions.push(eq(paddleEvents.eventType, eventType));

  const results = await db
    .select()
    .from(paddleEvents)
    .where(and(...conditions))
    .orderBy(desc(paddleEvents.receivedAt))
    .limit(limit)
    .offset(offset);

  return serialize(results);
}

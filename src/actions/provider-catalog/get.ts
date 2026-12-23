"use server";

import { getDb } from "@/lib/db/db";
import { providerCatalog } from "@/lib/db/schema";
import type { ProviderCatalogEntry } from "@/lib/db/schema";
import { ActionError, serialize, parseJson, getSession } from "../_lib";
import { eq, asc } from "drizzle-orm";

interface GetProviderCatalogEntryInput {
  id?: string;
  slug?: string;
}

export type SerializedProviderCatalogEntry = Omit<ProviderCatalogEntry, "capabilities"> & {
  capabilities: Record<string, unknown>;
};

export async function getProviderCatalogEntry({
  id,
  slug,
}: GetProviderCatalogEntryInput): Promise<SerializedProviderCatalogEntry> {
  const db = getDb();
  if (id) {
    const [result] = await db
      .select()
      .from(providerCatalog)
      .where(eq(providerCatalog.id, id))
      .limit(1);

    if (!result) {
      throw new ActionError("Provider not found", "NOT_FOUND", 404);
    }

    return serialize({
      ...result,
      capabilities: parseJson(result.capabilities, {} as Record<string, unknown>),
    });
  }

  if (slug) {
    const [result] = await db
      .select()
      .from(providerCatalog)
      .where(eq(providerCatalog.slug, slug))
      .limit(1);

    if (!result) {
      throw new ActionError("Provider not found", "NOT_FOUND", 404);
    }

    return serialize({
      ...result,
      capabilities: parseJson(result.capabilities, {} as Record<string, unknown>),
    });
  }

  throw new ActionError("Either id or slug is required", "VALIDATION_ERROR", 400);
}

export async function listProviderCatalog(): Promise<SerializedProviderCatalogEntry[]> {
  const db = getDb();
  await getSession();

  const results = await db
    .select()
    .from(providerCatalog)
    .where(eq(providerCatalog.isActive, true))
    .orderBy(asc(providerCatalog.displayName));

  return serialize(
    results.map((r) => ({
      ...r,
      capabilities: parseJson(r.capabilities, {} as Record<string, unknown>),
    })),
  );
}

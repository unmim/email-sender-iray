/**
 * Routing engine for selecting which email provider(s) to use.
 *
 * Routing rules allow organizations to:
 * - Route all emails through specific providers (matchType: "all")
 * - Route by sending domain (matchType: "domain")
 * - Route by email tag (matchType: "tag")
 *
 * Rules are sorted by priority (lower number = higher priority).
 * The first matching rule determines which providers to try.
 */

import { getDb } from "@/lib/db/db";
import { chunkForQuery } from "@/lib/db/query-chunk";
import { routingRules, emailProviders, providerHealth, providerCatalog } from "@/lib/db/schema";
import { eq, and, asc, inArray } from "drizzle-orm";
import type { RoutingRule, ProviderHealth } from "@/lib/db/schema";
import type { EmailProviderWithHealth } from "@/lib/providers/types";
import { parseJson } from "@/lib/crypto";
import { isCircuitOpen } from "@/lib/circuit-breaker";

interface ProviderWithSlug {
  id: string;
  providerId: string;
  displayName: string;
  encryptedCredentials: string;
  isEnabled: boolean;
  priority: number;
  costOverrideMicros: string | null;
  catalogCostPerEmailMicros: string | null;
  dailyLimit: number | null;
  monthlyLimit: number | null;
  providerSlug: string | null;
}

function toEmailProviderWithHealth(
  provider: ProviderWithSlug,
  health: ProviderHealth | undefined,
): EmailProviderWithHealth {
  return {
    id: provider.id,
    providerSlug: provider.providerSlug ?? provider.providerId,
    displayName: provider.displayName,
    encryptedCredentials: provider.encryptedCredentials,
    isEnabled: provider.isEnabled,
    priority: provider.priority,
    costOverrideMicros: provider.costOverrideMicros,
    catalogCostPerEmailMicros: provider.catalogCostPerEmailMicros,
    dailyLimit: provider.dailyLimit,
    monthlyLimit: provider.monthlyLimit,
    health: health
      ? {
          status: health.status,
          consecutiveFailures: health.consecutiveFailures,
          lastFailureAt: health.lastFailureAt,
          lastSuccessAt: health.lastSuccessAt,
          circuitOpenUntil: health.circuitOpenUntil,
        }
      : null,
  };
}

/**
 * Resolves the ordered list of providers to try for a given message.
 *
 * @param organizationId - The org to resolve routing for
 * @param message - Partial message info needed for rule matching
 * @returns Ordered list of providers (with health) to try, or empty array if none available
 */
export async function resolveRouting(
  organizationId: string,
  message: { fromAddress: string; tag?: string | null },
): Promise<EmailProviderWithHealth[]> {
  const db = getDb();

  // 1. Fetch active routing rules for this org, sorted by priority ASC
  const rules = await db
    .select()
    .from(routingRules)
    .where(and(eq(routingRules.organizationId, organizationId), eq(routingRules.isActive, true)))
    .orderBy(asc(routingRules.priority));

  let providerIds: string[] | null = null;

  // 2. Find the first matching rule
  for (const rule of rules) {
    if (ruleMatches(rule, message)) {
      const parsed = parseJson(rule.providerOrder, [] as string[]);
      providerIds = Array.isArray(parsed) ? parsed.filter((id) => typeof id === "string") : [];
      break;
    }
  }

  // A matching rule with a provider list defines both *which* providers may
  // be used and *in which order* they are tried. An empty list means "every
  // enabled provider, by priority".
  const orderedProviderIds = providerIds && providerIds.length > 0 ? providerIds : null;

  // 3. Fetch providers
  let providers: ProviderWithSlug[];
  const baseQuery = (where?: ReturnType<typeof and>) =>
    db
      .select({
        id: emailProviders.id,
        providerId: emailProviders.providerId,
        displayName: emailProviders.displayName,
        encryptedCredentials: emailProviders.encryptedCredentials,
        isEnabled: emailProviders.isEnabled,
        priority: emailProviders.priority,
        costOverrideMicros: emailProviders.costOverrideMicros,
        catalogCostPerEmailMicros: providerCatalog.baseCostPerEmailMicros,
        dailyLimit: emailProviders.dailyLimit,
        monthlyLimit: emailProviders.monthlyLimit,
        providerSlug: providerCatalog.slug,
      })
      .from(emailProviders)
      .leftJoin(providerCatalog, eq(emailProviders.providerId, providerCatalog.id))
      .where(where);

  if (orderedProviderIds) {
    const providerChunks = chunkForQuery(orderedProviderIds, 2);
    const results = await Promise.all(
      providerChunks.map((ids) =>
        baseQuery(
          and(
            eq(emailProviders.organizationId, organizationId),
            eq(emailProviders.isEnabled, true),
            inArray(emailProviders.id, ids),
          ),
        ),
      ),
    );
    providers = results.flat();
  } else {
    // Fallback: all enabled providers for this org
    providers = await baseQuery(
      and(eq(emailProviders.organizationId, organizationId), eq(emailProviders.isEnabled, true)),
    );
  }

  if (providers.length === 0) {
    return [];
  }

  // 4. Fetch health records for the selected providers
  const providerIdList = providers.map((p) => p.id);
  const healthRows: ProviderHealth[] = [];
  for (const group of chunkForQuery(providerIdList)) {
    const rows = await db
      .select()
      .from(providerHealth)
      .where(inArray(providerHealth.emailProviderId, group));
    healthRows.push(...rows);
  }

  const healthMap = new Map<string, ProviderHealth>();
  for (const h of healthRows) {
    healthMap.set(h.emailProviderId, h);
  }

  // 5. Combine, filter by circuit breaker, and sort by priority
  const result: EmailProviderWithHealth[] = [];
  for (const provider of providers) {
    const health = healthMap.get(provider.id) ?? undefined;

    // Skip if circuit is open
    if (health && isCircuitOpen(health)) {
      continue;
    }

    result.push(toEmailProviderWithHealth(provider, health));
  }

  // The matching rule defines the failover order: its providers are tried in
  // the order the user listed them ("first = tried first"). Without a rule —
  // or with a rule that lists no providers — every enabled provider is tried
  // by its own priority (lower = tried first).
  if (orderedProviderIds) {
    const orderIndex = new Map(orderedProviderIds.map((id, index) => [id, index]));
    result.sort(
      (a, b) =>
        (orderIndex.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
        (orderIndex.get(b.id) ?? Number.MAX_SAFE_INTEGER),
    );
  } else {
    result.sort((a, b) => a.priority - b.priority);
  }

  return result;
}

/**
 * Resolves a single provider by ID, scoped to an organization.
 *
 * Unlike `resolveRouting`, this ignores routing rules, enabled state, and the
 * circuit breaker. It is used by the dashboard "Test Send" feature, where the
 * user explicitly chooses which provider to exercise.
 *
 * @param organizationId - The org the provider must belong to
 * @param emailProviderId - The email provider record ID
 * @returns The provider with health info, or null if not found in this org
 */
export async function resolveProviderById(
  organizationId: string,
  emailProviderId: string,
): Promise<EmailProviderWithHealth | null> {
  const db = getDb();

  const [provider] = await db
    .select({
      id: emailProviders.id,
      providerId: emailProviders.providerId,
      displayName: emailProviders.displayName,
      encryptedCredentials: emailProviders.encryptedCredentials,
      isEnabled: emailProviders.isEnabled,
      priority: emailProviders.priority,
      costOverrideMicros: emailProviders.costOverrideMicros,
      catalogCostPerEmailMicros: providerCatalog.baseCostPerEmailMicros,
      dailyLimit: emailProviders.dailyLimit,
      monthlyLimit: emailProviders.monthlyLimit,
      providerSlug: providerCatalog.slug,
    })
    .from(emailProviders)
    .leftJoin(providerCatalog, eq(emailProviders.providerId, providerCatalog.id))
    .where(
      and(
        eq(emailProviders.id, emailProviderId),
        eq(emailProviders.organizationId, organizationId),
      ),
    )
    .limit(1);

  if (!provider) {
    return null;
  }

  const [health] = await db
    .select()
    .from(providerHealth)
    .where(eq(providerHealth.emailProviderId, emailProviderId))
    .limit(1);

  return toEmailProviderWithHealth(provider, health);
}

/**
 * Checks if a routing rule matches the given message.
 */
function ruleMatches(
  rule: RoutingRule,
  message: { fromAddress: string; tag?: string | null },
): boolean {
  switch (rule.matchType) {
    case "all":
      return true;

    case "domain":
      if (!rule.matchValue) return false;
      const fromDomain = message.fromAddress.split("@")[1]?.toLowerCase();
      const ruleDomain = rule.matchValue.toLowerCase();
      return fromDomain === ruleDomain;

    case "tag":
      if (!rule.matchValue) return false;
      return message.tag === rule.matchValue;

    default:
      return false;
  }
}

/**
 * Circuit breaker implementation for email provider health management.
 *
 * When a provider experiences consecutive failures, we temporarily stop
 * sending to it (open the circuit) to avoid wasting time and resources.
 * After a cooldown period, the circuit closes and we try again.
 *
 * Threshold configuration:
 * - 3 consecutive failures → status = "degraded" (still tries but logs)
 * - 5 consecutive failures → status = "down", circuit opens for 30 minutes
 *
 * These thresholds are hardcoded for MVP and can be made configurable later.
 */

import type { ProviderHealthStatus } from "@/lib/db/schema";

/** Number of consecutive failures before the circuit opens. */
const CIRCUIT_OPEN_THRESHOLD = 5;

/** Number of consecutive failures before marking as degraded. */
const DEGRADED_THRESHOLD = 3;

/** How long the circuit stays open before retrying (30 minutes). */
const CIRCUIT_OPEN_DURATION_MS = 30 * 60 * 1000;

/**
 * The minimal shape of a health record required by the circuit breaker.
 * Both the full `ProviderHealth` row and the simplified `EmailProviderWithHealth.health`
 * object satisfy this interface.
 */
export interface HealthSnapshot {
  consecutiveFailures: number;
  circuitOpenUntil: string | null;
}

/** Health updates produced by the circuit breaker. */
export interface HealthUpdate {
  status: ProviderHealthStatus;
  consecutiveFailures: number;
  lastFailureAt?: string;
  lastSuccessAt?: string;
  circuitOpenUntil: string | null;
  updatedAt: string;
}

/**
 * Checks if a provider's circuit is currently open.
 * If circuitOpenUntil is set and in the future, the circuit is open.
 *
 * @param health - The provider health snapshot
 * @returns true if the circuit is open (should skip this provider)
 */
export function isCircuitOpen(health: HealthSnapshot): boolean {
  if (!health.circuitOpenUntil) return false;
  return new Date(health.circuitOpenUntil) > new Date();
}

/**
 * Returns the updates to apply after a successful send to a provider.
 * Resets all failure counters and marks the provider as healthy.
 */
export function recordSuccess(): HealthUpdate {
  return {
    status: "healthy",
    consecutiveFailures: 0,
    lastSuccessAt: new Date().toISOString(),
    circuitOpenUntil: null,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Returns the updates to apply after a failed send to a provider.
 * Increments the failure counter and potentially opens the circuit.
 *
 * @param currentHealth - The current health snapshot (or null if unknown)
 */
export function recordFailure(currentHealth: HealthSnapshot | null): HealthUpdate {
  const now = new Date().toISOString();
  const consecutiveFailures = (currentHealth?.consecutiveFailures ?? 0) + 1;

  let status: ProviderHealthStatus = "healthy";
  let circuitOpenUntil: string | null = currentHealth?.circuitOpenUntil ?? null;

  if (consecutiveFailures >= CIRCUIT_OPEN_THRESHOLD) {
    status = "down";
    circuitOpenUntil = new Date(Date.now() + CIRCUIT_OPEN_DURATION_MS).toISOString();
  } else if (consecutiveFailures >= DEGRADED_THRESHOLD) {
    status = "degraded";
  }

  return {
    status,
    consecutiveFailures,
    lastFailureAt: now,
    circuitOpenUntil,
    updatedAt: now,
  };
}

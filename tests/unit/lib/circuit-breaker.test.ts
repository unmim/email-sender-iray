import { afterEach, describe, it, expect, vi } from "vitest";
import { isCircuitOpen, recordSuccess, recordFailure } from "@/lib/circuit-breaker";

afterEach(() => {
  vi.useRealTimers();
});

describe("isCircuitOpen", () => {
  it("returns false when circuitOpenUntil is null", () => {
    expect(isCircuitOpen({ consecutiveFailures: 5, circuitOpenUntil: null })).toBe(false);
  });

  it("returns false when circuitOpenUntil is an empty string", () => {
    expect(isCircuitOpen({ consecutiveFailures: 5, circuitOpenUntil: "" })).toBe(false);
  });

  it("returns true when circuitOpenUntil is in the future", () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    expect(isCircuitOpen({ consecutiveFailures: 5, circuitOpenUntil: future })).toBe(true);
  });

  it("returns false when circuitOpenUntil is in the past", () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    expect(isCircuitOpen({ consecutiveFailures: 5, circuitOpenUntil: past })).toBe(false);
  });

  it("returns false exactly at the circuit expiry instant", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:30:00.000Z"));

    expect(
      isCircuitOpen({
        consecutiveFailures: 5,
        circuitOpenUntil: "2026-01-01T00:30:00.000Z",
      }),
    ).toBe(false);
  });
});

describe("recordSuccess", () => {
  it("resets failure state to healthy", () => {
    const update = recordSuccess();
    expect(update.status).toBe("healthy");
    expect(update.consecutiveFailures).toBe(0);
    expect(update.circuitOpenUntil).toBeNull();
    expect(update.lastSuccessAt).toBeDefined();
    expect(update.updatedAt).toBeDefined();
  });
});

describe("recordFailure", () => {
  it("increments from null health as first failure", () => {
    const update = recordFailure(null);
    expect(update.consecutiveFailures).toBe(1);
    expect(update.status).toBe("healthy");
    expect(update.circuitOpenUntil).toBeNull();
    expect(update.lastFailureAt).toBeDefined();
  });

  it("stays healthy below degraded threshold", () => {
    const update = recordFailure({
      consecutiveFailures: 1,
      circuitOpenUntil: null,
    });
    expect(update.consecutiveFailures).toBe(2);
    expect(update.status).toBe("healthy");
  });

  it("marks degraded at 3 consecutive failures", () => {
    const update = recordFailure({
      consecutiveFailures: 2,
      circuitOpenUntil: null,
    });
    expect(update.consecutiveFailures).toBe(3);
    expect(update.status).toBe("degraded");
    expect(update.circuitOpenUntil).toBeNull();
  });

  it("stays degraded at 4 failures", () => {
    const update = recordFailure({
      consecutiveFailures: 3,
      circuitOpenUntil: null,
    });
    expect(update.status).toBe("degraded");
    expect(update.consecutiveFailures).toBe(4);
  });

  it("opens circuit at 5 consecutive failures", () => {
    const update = recordFailure({
      consecutiveFailures: 4,
      circuitOpenUntil: null,
    });
    expect(update.consecutiveFailures).toBe(5);
    expect(update.status).toBe("down");
    expect(update.circuitOpenUntil).not.toBeNull();
    expect(new Date(update.circuitOpenUntil!).getTime()).toBeGreaterThan(Date.now());
  });

  it("re-opens circuit when already open and still failing", () => {
    const existingOpen = new Date(Date.now() + 10_000).toISOString();
    const update = recordFailure({
      consecutiveFailures: 5,
      circuitOpenUntil: existingOpen,
    });
    expect(update.status).toBe("down");
    expect(update.consecutiveFailures).toBe(6);
    expect(update.circuitOpenUntil).not.toBeNull();
  });

  it("keeps the circuit open for 30 minutes", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00.000Z"));

    const update = recordFailure({ consecutiveFailures: 4, circuitOpenUntil: null });

    expect(update.circuitOpenUntil).toBe("2026-01-01T00:30:00.000Z");
  });
});

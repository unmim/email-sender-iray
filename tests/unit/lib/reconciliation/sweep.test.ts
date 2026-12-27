import { describe, it, expect, vi, beforeEach } from "vitest";

import { sweepStaleMessages } from "@/lib/reconciliation/sweep";
import type { StaleMessageRef } from "@/lib/reconciliation/sweep";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date("2026-10-27T12:00:00Z").getTime();

type Rows = Array<{
  id: string;
  organizationId: string;
  createdAt: string;
  scheduledAt?: string | null;
}>;

function dbReturning(rowsByCall: Rows[]): {
  sweep: () => Promise<{
    stalePendingReconciliation: StaleMessageRef[];
    stuckSending: StaleMessageRef[];
  }>;
} {
  let call = 0;
  const db = {
    select: vi.fn(() => {
      const rows = rowsByCall[call] ?? [];
      call += 1;
      const builder: Record<string, unknown> = {};
      builder.from = vi.fn(() => builder);
      builder.where = vi.fn(() => rows);
      return builder;
    }),
  };
  return {
    sweep: () => sweepStaleMessages(db as never, NOW),
  };
}

describe("sweepStaleMessages", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("surfaces pending_reconciliation messages older than 7 days", async () => {
    const { sweep } = dbReturning([
      [
        {
          id: "msg_old",
          organizationId: "org_1",
          createdAt: new Date(NOW - 8 * DAY_MS).toISOString(),
          scheduledAt: null,
        },
      ],
      [],
    ]);

    const summary = await sweep();

    expect(summary.stalePendingReconciliation).toHaveLength(1);
    expect(summary.stalePendingReconciliation[0]).toMatchObject({
      id: "msg_old",
      organizationId: "org_1",
    });
    expect(summary.stalePendingReconciliation[0]?.ageMs).toBeGreaterThan(7 * DAY_MS);
    expect(summary.stuckSending).toEqual([]);
  });

  it("surfaces sending messages stuck for over an hour", async () => {
    const { sweep } = dbReturning([
      [],
      [
        {
          id: "msg_stuck",
          organizationId: "org_1",
          createdAt: new Date(NOW - 2 * HOUR_MS).toISOString(),
          scheduledAt: null,
        },
      ],
    ]);

    const summary = await sweep();

    expect(summary.stuckSending).toHaveLength(1);
    expect(summary.stuckSending[0]).toMatchObject({ id: "msg_stuck" });
    expect(summary.stalePendingReconciliation).toEqual([]);
  });

  it("uses the later of createdAt and scheduledAt for stuck-sending age", async () => {
    const { sweep } = dbReturning([
      [],
      [
        {
          id: "msg_rescheduled",
          organizationId: "org_1",
          createdAt: new Date(NOW - 5 * HOUR_MS).toISOString(),
          scheduledAt: new Date(NOW - 30 * 60 * 1000).toISOString(),
        },
      ],
    ]);

    const summary = await sweep();

    expect(summary.stuckSending).toEqual([]);
  });
});

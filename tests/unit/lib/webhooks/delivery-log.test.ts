import { describe, it, expect, vi, afterEach } from "vitest";
import type { D1Db } from "@/lib/db/d1-client";
import { recordWebhookDelivery } from "@/lib/webhooks/delivery-log";
import { argsFor, mockDb } from "../../actions/_db-mock";

const ATTEMPT = {
  organizationId: "org_001",
  endpointId: "ep_001",
  eventId: "evt_outbound_001",
  eventType: "delivered",
  attempt: 2,
  outcome: "retried" as const,
  statusCode: 503,
};

describe("recordWebhookDelivery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes one attempt row with the event, status, and reason", async () => {
    const mock = mockDb();

    await recordWebhookDelivery(mock.db as unknown as D1Db, {
      ...ATTEMPT,
      error: "network_error",
    });

    expect(argsFor(mock.history, "values")).toEqual([
      [
        {
          organizationId: "org_001",
          endpointId: "ep_001",
          eventId: "evt_outbound_001",
          eventType: "delivered",
          attempt: 2,
          outcome: "retried",
          statusCode: 503,
          error: "network_error",
        },
      ],
    ]);
  });

  it("stores null for an attempt with no status code or reason", async () => {
    const mock = mockDb();

    await recordWebhookDelivery(mock.db as unknown as D1Db, {
      organizationId: "org_001",
      endpointId: "ep_001",
      eventId: "evt_outbound_002",
      eventType: "bounced",
      attempt: 1,
      outcome: "delivered",
    });

    expect(argsFor(mock.history, "values")[0]?.[0]).toMatchObject({
      statusCode: null,
      error: null,
    });
  });

  it("never fails the delivery when the log write fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const db = {
      insert: () => {
        throw new Error("db unavailable");
      },
    } as unknown as D1Db;

    await expect(recordWebhookDelivery(db, ATTEMPT)).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledTimes(1);
    const errorCall = vi.mocked(console.error).mock.calls[0];
    expect(errorCall).toHaveLength(1);
    expect(JSON.parse(String(errorCall?.[0]))).toMatchObject({
      level: "error",
      event: "webhooks.delivery_log_failed",
      endpointId: ATTEMPT.endpointId,
      eventId: ATTEMPT.eventId,
      error: { name: "Error", message: "db unavailable" },
    });
  });
});

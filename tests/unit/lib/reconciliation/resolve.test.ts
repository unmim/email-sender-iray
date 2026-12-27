import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/provider-credentials", () => ({
  decryptCredentials: vi.fn(),
}));

vi.mock("@/lib/providers", () => ({
  getAdapter: vi.fn(),
}));

vi.mock("@/lib/plan-queries", () => ({
  fetchActivePlanForOrg: vi.fn(),
}));

vi.mock("@/lib/plan-grants", () => ({
  fetchActiveGrantForOrg: vi.fn(),
}));

vi.mock("@/lib/reconciliation/resend-probe", () => ({
  probeResendEmailStatus: vi.fn(),
}));

import { decryptCredentials } from "@/lib/provider-credentials";
import { getAdapter } from "@/lib/providers";
import { fetchActivePlanForOrg } from "@/lib/plan-queries";
import { probeResendEmailStatus } from "@/lib/reconciliation/resend-probe";
import {
  reconcilePendingMessages,
  REISSUE_MAX_AGE_MS,
  RECONCILIATION_GRACE_MS,
} from "@/lib/reconciliation/resolve";
import {
  auditLogs,
  emailMessages,
  providerEvents,
  sendAttempts,
  suppressions,
  usageLedger,
} from "@/lib/db/schema";
import type { EmailMessage, EmailProvider, SendAttempt } from "@/lib/db/schema";
import { fakeResendApiKey } from "../../../helpers/fake-keys";

const API_KEY = fakeResendApiKey("resolve");

const mockedDecrypt = vi.mocked(decryptCredentials);
const mockedGetAdapter = vi.mocked(getAdapter);
const mockedFetchPlan = vi.mocked(fetchActivePlanForOrg);
const mockedProbe = vi.mocked(probeResendEmailStatus);

const NOW = new Date("2026-10-27T12:00:00Z").getTime();
const HOUR_MS = 60 * 60 * 1000;

const PROVIDER_ROW = {
  id: "ep_resend_prod",
  organizationId: "org_esiray_1",
  providerId: "cat_resend",
  displayName: "Resend Prod",
  encryptedCredentials: "enc_blob",
  encryptedWebhookSecret: null,
  encryptionKeyVersion: 1,
  isEnabled: true,
  priority: 100,
  costPerEmailMicros: "0",
  costOverrideMicros: null,
  dailyLimit: null,
  monthlyLimit: null,
  createdAt: "2026-10-01T00:00:00Z",
  updatedAt: "2026-10-01T00:00:00Z",
} as EmailProvider;

const BREVO_ROW = {
  ...PROVIDER_ROW,
  id: "ep_brevo_prod",
  displayName: "Brevo Prod",
  costOverrideMicros: "250",
} as EmailProvider;

function messageFixture(overrides: Partial<EmailMessage> = {}): EmailMessage {
  return {
    id: "msg_amb_001",
    organizationId: "org_esiray_1",
    apiKeyId: "key_1",
    idempotencyKey: "customer-key-1",
    fromAddress: "alerts@esiray.test",
    replyToAddress: null,
    toAddresses: JSON.stringify(["recipient@example.com"]),
    subject: "Server down",
    htmlBody: "<p>Server down</p>",
    textBody: "Server down",
    tag: null,
    status: "pending_reconciliation",
    scheduledAt: null,
    isTest: false,
    finalProviderId: null,
    attemptCount: 1,
    totalCostMicros: "400",
    metadata: "{}",
    createdAt: new Date(NOW - 6 * HOUR_MS).toISOString(),
    completedAt: null,
    ...overrides,
  } as EmailMessage;
}

function attemptFixture(
  overrides: {
    attempt?: Partial<SendAttempt>;
    providerRow?: EmailProvider | null;
    catalogSlug?: string | null;
  } = {},
): {
  attempt: SendAttempt;
  providerRow: EmailProvider | null;
  catalogSlug: string | null;
} {
  const attempt = {
    id: "att_001",
    emailMessageId: "msg_amb_001",
    emailProviderId: "ep_resend_prod",
    attemptNumber: 1,
    status: "timeout",
    providerMessageId: null,
    errorCode: "TIMEOUT",
    errorMessage: "Request timed out",
    latencyMs: 10000,
    costMicros: "400",
    createdAt: new Date(NOW - 6 * HOUR_MS + 5000).toISOString(),
    ...overrides.attempt,
  } as SendAttempt;
  return {
    attempt,
    providerRow: overrides.providerRow === undefined ? PROVIDER_ROW : overrides.providerRow,
    catalogSlug: overrides.catalogSlug === undefined ? "resend" : overrides.catalogSlug,
  };
}

interface InsertRecord {
  table: unknown;
  values: unknown;
  conflict: string | null;
}

function makeDb(
  pending: EmailMessage[],
  attempts: Array<{
    attempt: SendAttempt;
    providerRow: EmailProvider | null;
    catalogSlug: string | null;
  }>,
  failSelectCall: number | null = null,
) {
  const inserts: InsertRecord[] = [];
  const updates: Array<{ table: unknown; set: unknown }> = [];
  let selectCall = 0;

  const pendingResult = pending;
  const attemptsResult = attempts;

  const db = {
    select: vi.fn(() => {
      selectCall += 1;
      if (selectCall === failSelectCall) {
        throw new Error("d1 unavailable");
      }
      let table: unknown = null;
      const rowsForTable = (): unknown[] => {
        if (table === emailMessages) return pendingResult;
        if (table === sendAttempts) return attemptsResult;
        return [];
      };
      const builder: Record<string, unknown> = {};
      builder.from = vi.fn((selected: unknown) => {
        table = selected;
        return builder;
      });
      builder.leftJoin = vi.fn(() => builder);
      builder.orderBy = vi.fn(() => Promise.resolve(rowsForTable()));
      builder.where = vi.fn(() => {
        const thenable = Object.assign(Promise.resolve(rowsForTable()), {
          orderBy: vi.fn(() => Promise.resolve(rowsForTable())),
        });
        return thenable;
      });
      return builder;
    }),
    insert: vi.fn((table: unknown) => {
      const record: InsertRecord = { table, values: null, conflict: null };
      inserts.push(record);
      const chainable = {
        values: vi.fn((values: unknown) => {
          record.values = values;
          return chainable;
        }),
        onConflictDoNothing: vi.fn(() => {
          record.conflict = "nothing";
          return chainable;
        }),
        onConflictDoUpdate: vi.fn(() => {
          record.conflict = "update";
          return chainable;
        }),
      };
      return chainable;
    }),
    update: vi.fn((table: unknown) => {
      const chainable = {
        set: vi.fn((set: unknown) => {
          updates.push({ table, set });
          return chainable;
        }),
        where: vi.fn(() => chainable),
      };
      return chainable;
    }),
  };

  return { db, inserts, updates };
}

function insertInto(records: InsertRecord[], marker: unknown): InsertRecord[] {
  return records.filter((r) => r.table === marker);
}

describe("reconciliation thresholds", () => {
  const HOUR_MS = 60 * 60 * 1000;

  it("stays inside Resend's 24h idempotency-key retention (re-issue window 23h)", () => {
    expect(REISSUE_MAX_AGE_MS).toBe(23 * HOUR_MS);
  });

  it("grants webhooks one hour before reconciliation acts", () => {
    expect(RECONCILIATION_GRACE_MS).toBe(HOUR_MS);
  });
});

describe("reconcilePendingMessages", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedDecrypt.mockResolvedValue({ api_key: API_KEY });
    mockedFetchPlan.mockResolvedValue(null);
  });

  it("leaves messages whose attempts are all on non-capable providers for the operator", async () => {
    const message = messageFixture();
    const { db, updates } = makeDb(
      [message],
      [attemptFixture({ providerRow: BREVO_ROW, catalogSlug: "brevo" })],
    );

    const summary = await reconcilePendingMessages(db as never, NOW);

    expect(summary).toEqual({
      examined: 1,
      reissued: 0,
      probeResolved: 0,
      probeAwaitingResolution: 0,
      reissueFailed: 0,
      leftForOperator: 1,
      errored: 0,
    });
    expect(mockedGetAdapter).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });

  it("keeps resolving the remaining messages when one message errors and counts the error", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, updates } = makeDb(
      [messageFixture({ id: "msg_ok" }), messageFixture({ id: "msg_err" })],
      [attemptFixture({ providerRow: BREVO_ROW, catalogSlug: "brevo" })],
      3,
    );

    try {
      const summary = await reconcilePendingMessages(db as never, NOW);

      expect(summary).toEqual({
        examined: 2,
        reissued: 0,
        probeResolved: 0,
        probeAwaitingResolution: 0,
        reissueFailed: 0,
        leftForOperator: 1,
        errored: 1,
      });
      expect(consoleError).toHaveBeenCalledTimes(1);
      const errorCall = consoleError.mock.calls[0];
      expect(errorCall).toHaveLength(1);
      expect(JSON.parse(String(errorCall?.[0]))).toMatchObject({
        level: "error",
        event: "reconciliation.message_failed",
        messageId: "msg_err",
        error: { name: "Error", message: "d1 unavailable" },
      });
      expect(updates).toHaveLength(0);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("leaves messages too old for a provably idempotent re-issue for the operator", async () => {
    const message = messageFixture({
      createdAt: new Date(NOW - REISSUE_MAX_AGE_MS - HOUR_MS).toISOString(),
    });
    const { db, updates } = makeDb([message], [attemptFixture()]);

    const summary = await reconcilePendingMessages(db as never, NOW);

    expect(summary.leftForOperator).toBe(1);
    expect(summary.reissued).toBe(0);
    expect(updates).toHaveLength(0);
  });

  it("re-issues via Resend with the original idempotency key and resolves delivered", async () => {
    const message = messageFixture();
    const attemptRow = attemptFixture();
    const adapter = { send: vi.fn() };
    adapter.send.mockResolvedValue({
      success: true,
      providerMessageId: "resend_original_id",
      costMicros: "400",
      latencyMs: 180,
    });
    mockedGetAdapter.mockReturnValue(adapter as never);

    const { db, inserts, updates } = makeDb([message], [attemptRow]);
    const summary = await reconcilePendingMessages(db as never, NOW);

    expect(summary.reissued).toBe(1);
    expect(summary.reissueFailed).toBe(0);
    expect(adapter.send).toHaveBeenCalledTimes(1);

    const [paramsArg, credentialsArg] = adapter.send.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, string>,
    ];
    expect(paramsArg).toMatchObject({
      from: "alerts@esiray.test",
      to: ["recipient@example.com"],
      subject: "Server down",
      idempotencyKey: "msg_amb_001",
    });
    expect(credentialsArg.api_key).toBe(API_KEY);

    const attemptInserts = insertInto(inserts, sendAttempts);
    expect(attemptInserts).toHaveLength(1);
    expect(attemptInserts[0]?.values).toMatchObject({
      attemptNumber: 2,
      status: "success",
      providerMessageId: "resend_original_id",
    });

    const messageUpdate = updates.find((u) => u.table === emailMessages);
    expect(messageUpdate?.set).toMatchObject({
      status: "delivered",
      finalProviderId: "ep_resend_prod",
      totalCostMicros: "400",
    });

    const usageInserts = insertInto(inserts, usageLedger);
    expect(usageInserts).toHaveLength(1);
    expect(usageInserts[0]?.values).toMatchObject({
      organizationId: "org_esiray_1",
      emailsSent: 1,
      totalCostMicros: "400",
    });
  });

  it("records the failed re-issue and keeps the message pending on provider rejection", async () => {
    const message = messageFixture();
    const attemptRow = attemptFixture();
    const adapter = { send: vi.fn() };
    adapter.send.mockResolvedValue({
      success: false,
      errorCode: "invalid_idempotent_request",
      errorMessage: "Idempotency key was used with a different payload",
    });
    mockedGetAdapter.mockReturnValue(adapter as never);

    const { db, inserts, updates } = makeDb([message], [attemptRow]);
    const summary = await reconcilePendingMessages(db as never, NOW);

    expect(summary.reissueFailed).toBe(1);
    expect(summary.reissued).toBe(0);

    const attemptInserts = insertInto(inserts, sendAttempts);
    expect(attemptInserts[0]?.values).toMatchObject({
      status: "failed",
      errorCode: "invalid_idempotent_request",
    });

    const messageUpdate = updates.find((u) => u.table === emailMessages);
    expect(messageUpdate).toBeUndefined();

    const usageInserts = insertInto(inserts, usageLedger);
    expect(usageInserts).toHaveLength(0);
  });

  it("resolves delivered through the Resend status probe and sets the final provider", async () => {
    const message = messageFixture();
    const attemptRow = attemptFixture({
      attempt: {
        ...attemptFixture().attempt,
        providerMessageId: "resend_probe_id",
      },
    });
    mockedProbe.mockResolvedValue({ outcome: "delivered", lastEvent: "opened" });

    const { db, inserts, updates } = makeDb([message], [attemptRow]);
    const summary = await reconcilePendingMessages(db as never, NOW);

    expect(summary.probeResolved).toBe(1);
    expect(summary.reissued).toBe(0);
    expect(mockedGetAdapter).not.toHaveBeenCalled();

    const messageUpdate = updates.find((u) => u.table === emailMessages);
    expect(messageUpdate?.set).toMatchObject({
      status: "delivered",
      finalProviderId: "ep_resend_prod",
    });

    const eventInserts = insertInto(inserts, providerEvents);
    expect(eventInserts).toHaveLength(1);
    expect(eventInserts[0]?.conflict).toBe("nothing");
    expect(eventInserts[0]?.values).toMatchObject({
      eventType: "delivered",
      recipient: "",
      providerEventId: "",
      dedupeKey: `v1|attempt:att_001|type:delivered|recipient:|at:${new Date(NOW).toISOString()}`,
      stateAppliedAt: new Date(NOW).toISOString(),
    });

    const usageInserts = insertInto(inserts, usageLedger);
    expect(usageInserts).toHaveLength(1);
  });

  it("resolves bounced through the probe and suppresses the recipient", async () => {
    const message = messageFixture();
    const attemptRow = attemptFixture({
      attempt: {
        ...attemptFixture().attempt,
        providerMessageId: "resend_probe_id",
      },
    });
    mockedProbe.mockResolvedValue({ outcome: "bounced", lastEvent: "bounced" });

    const { db, inserts, updates } = makeDb([message], [attemptRow]);
    const summary = await reconcilePendingMessages(db as never, NOW);

    expect(summary.probeResolved).toBe(1);

    const messageUpdate = updates.find((u) => u.table === emailMessages);
    expect(messageUpdate?.set).toMatchObject({ status: "bounced" });

    const suppressionInserts = insertInto(inserts, suppressions);
    expect(suppressionInserts).toHaveLength(1);
    expect(suppressionInserts[0]?.values).toMatchObject({
      emailAddress: "recipient@example.com",
      reason: "bounced",
    });

    const usageInserts = insertInto(inserts, usageLedger);
    expect(usageInserts).toHaveLength(0);
  });

  it("leaves the message pending when the probe is inconclusive", async () => {
    const message = messageFixture();
    const attemptRow = attemptFixture({
      attempt: {
        ...attemptFixture().attempt,
        providerMessageId: "resend_probe_id",
      },
    });
    mockedProbe.mockResolvedValue({ outcome: "unresolved", lastEvent: "emailed" });

    const { db, updates, inserts } = makeDb([message], [attemptRow]);
    const summary = await reconcilePendingMessages(db as never, NOW);

    expect(summary.probeAwaitingResolution).toBe(1);
    expect(summary.probeResolved).toBe(0);
    expect(updates).toHaveLength(0);
    expect(insertInto(inserts, usageLedger)).toHaveLength(0);
  });

  it("writes an audit record for every resolution", async () => {
    const message = messageFixture();
    const attemptRow = attemptFixture({
      attempt: {
        ...attemptFixture().attempt,
        providerMessageId: "resend_probe_id",
      },
    });
    mockedProbe.mockResolvedValue({ outcome: "delivered", lastEvent: "delivered" });

    const { db, inserts } = makeDb([message], [attemptRow]);
    await reconcilePendingMessages(db as never, NOW);

    const auditInserts = insertInto(inserts, auditLogs);
    expect(auditInserts).toHaveLength(1);
    const auditRecord = auditInserts[0]?.values as Record<string, unknown>;
    expect(auditRecord.action).toBe("reconciliation.resend_probe");
    expect(auditRecord.actorType).toBe("system");
    expect(auditRecord.targetType).toBe("email_message");
    expect(auditRecord.targetId).toBe("msg_amb_001");
  });

  it("does not increment usage for test-mode message resolutions", async () => {
    const message = messageFixture({ isTest: true });
    const attemptRow = attemptFixture();
    const adapter = { send: vi.fn() };
    adapter.send.mockResolvedValue({
      success: true,
      providerMessageId: "resend_test_id",
      costMicros: "0",
      latencyMs: 100,
    });
    mockedGetAdapter.mockReturnValue(adapter as never);

    const { db, inserts } = makeDb([message], [attemptRow]);
    const summary = await reconcilePendingMessages(db as never, NOW);

    expect(summary.reissued).toBe(1);
    expect(insertInto(inserts, usageLedger)).toHaveLength(0);
    expect(insertInto(inserts, sendAttempts)).toHaveLength(1);
  });
});

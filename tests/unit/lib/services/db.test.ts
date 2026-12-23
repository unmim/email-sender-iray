import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({
  getDb: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import {
  createEmailMessageInternal,
  createOrGetEmailMessageInternal,
  createSendAttemptInternal,
  updateProviderHealthInternal,
  createProviderEventInternal,
  createSuppressionInternal,
  checkSuppressions,
  updateEmailMessageInternal,
  incrementUsageInternal,
  createAuditLogInternal,
  isFromDomainRegistered,
  claimMessageForProcessingInternal,
  fetchStoredSendOutcomeInternal,
} from "@/lib/services/db";
import type {
  EmailMessage,
  SendAttempt,
  ProviderHealth,
  ProviderEvent,
  Suppression,
  AuditLog,
} from "@/lib/db/schema";
import { FREE_PLAN_INCLUDED_VOLUME } from "@/lib/plans-data";

const mockedGetDb = vi.mocked(getDb);

const INSERTED_ROW: EmailMessage = {
  id: "msg_001",
  organizationId: "org_001",
  apiKeyId: null,
  idempotencyKey: null,
  fromAddress: "sender@esiray.test",
  replyToAddress: null,
  toAddresses: JSON.stringify(["recipient@example.com"]),
  subject: "Test",
  htmlBody: null,
  textBody: null,
  tag: null,
  status: "queued",
  scheduledAt: null,
  scheduleId: null,
  isTest: true,
  emailProviderId: null,
  finalProviderId: null,
  attemptCount: 0,
  totalCostMicros: "0",
  metadata: "{}",
  createdAt: new Date().toISOString(),
  completedAt: null,
};

const SEND_ATTEMPT_ROW: SendAttempt = {
  id: "sa_1",
  emailMessageId: "msg_1",
  emailProviderId: "ep_1",
  attemptNumber: 1,
  status: "delivered",
  providerMessageId: "pm_1",
  errorCode: null,
  errorMessage: null,
  latencyMs: 100,
  costMicros: "400",
  createdAt: new Date().toISOString(),
};

const HEALTH_ROW: ProviderHealth = {
  id: "ph_1",
  emailProviderId: "ep_1",
  status: "healthy",
  consecutiveFailures: 0,
  lastFailureAt: null,
  lastSuccessAt: null,
  circuitOpenUntil: null,
  updatedAt: new Date().toISOString(),
};

const EVENT_ROW: ProviderEvent = {
  id: "pe_1",
  emailMessageId: "msg_1",
  sendAttemptId: null,
  eventType: "delivered",
  rawPayload: null,
  occurredAt: new Date().toISOString(),
  recipient: "recipient@example.com",
  providerEventId: "",
  dedupeKey: "v1|attempt:msg_1|type:delivered|recipient:recipient@example.com|at:2026-09-25",
  stateAppliedAt: null,
  fanoutSentAt: null,
  createdAt: new Date().toISOString(),
};

const SUPPRESSION_ROW: Suppression = {
  id: "sup_1",
  organizationId: "org_1",
  emailAddress: "bounced@example.com",
  reason: "hard_bounce",
  sourceProviderId: null,
  sourceEventId: null,
  note: null,
  createdAt: new Date().toISOString(),
};

const AUDIT_LOG_ROW: AuditLog = {
  id: "log_001",
  organizationId: "org_001",
  actorType: "user",
  actorUserId: "user_1",
  actorApiKeyId: null,
  action: "provider.connected",
  targetType: "email_provider",
  targetId: "ep_001",
  metadata: '{"providerId":"resend"}',
  ipAddress: "203.0.113.7",
  userAgent: "Mozilla/5.0",
  createdAt: "2026-09-25T00:00:00.000Z",
};

function mockDbWith({
  selectResults = [] as Record<string, unknown>[][],
  insertReturning = [] as Record<string, unknown>[],
  updateReturning = [] as Record<string, unknown>[],
  emptyUpdateSetCapture = false,
  rejectInsert = false,
} = {}): {
  values: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  whereSpy: ReturnType<typeof vi.fn>;
  onConflictDoUpdate: ReturnType<typeof vi.fn>;
} {
  let selectCall = 0;
  const values = vi.fn().mockReturnThis();
  const set = vi.fn().mockReturnThis();
  const whereSpy = vi.fn().mockReturnThis();
  const returning = vi.fn().mockResolvedValue(updateReturning);
  const insertReturningFn = vi.fn(() =>
    rejectInsert
      ? Promise.reject(new Error("UNIQUE constraint failed: email_messages"))
      : Promise.resolve(insertReturning),
  );
  const onConflictDoUpdate = vi.fn().mockImplementation(() => ({
    returning: insertReturningFn,
  }));

  const selectChain = {
    from: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    leftJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn(() => {
      const rows = selectResults[selectCall] ?? [];
      selectCall += 1;
      return Promise.resolve(rows);
    }),
    orderBy: vi.fn(() => {
      const rows = selectResults[selectCall] ?? [];
      selectCall += 1;
      return Promise.resolve(rows);
    }),
    then: (
      onfulfilled?: ((value: Record<string, unknown>[]) => unknown) | null,
      onrejected?: ((reason: unknown) => unknown) | null,
    ): Promise<unknown> => {
      const rows = selectResults[selectCall] ?? [];
      selectCall += 1;
      return Promise.resolve(rows).then(onfulfilled, onrejected);
    },
  };

  const db = {
    select: vi.fn().mockReturnValue(selectChain),
    insert: vi.fn().mockReturnValue({
      values,
      returning: insertReturningFn,
      onConflictDoUpdate,
      onConflictDoNothing: vi.fn().mockImplementation(() => ({
        returning: insertReturningFn,
      })),
    }),
    update: vi.fn().mockReturnValue({ set, where: whereSpy, returning }),
    batch: vi.fn().mockResolvedValue([]),
  };

  if (emptyUpdateSetCapture) {
    db.update = vi.fn().mockImplementation(() => ({
      set,
      where: whereSpy,
      returning,
    }));
  }

  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { values, set, whereSpy, onConflictDoUpdate };
}

describe("createEmailMessageInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("persists isTest=true on the inserted message", async () => {
    const { values } = mockDbWith({ insertReturning: [INSERTED_ROW] });

    const result = await createEmailMessageInternal({
      organizationId: "org_001",
      fromAddress: "sender@esiray.test",
      toAddresses: ["recipient@example.com"],
      subject: "ESIray Test Email",
      tag: "test",
      isTest: true,
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        fromAddress: "sender@esiray.test",
        toAddresses: JSON.stringify(["recipient@example.com"]),
        isTest: true,
      }),
    );
    expect(result).toEqual(INSERTED_ROW);
  });

  it("defaults isTest to false when not provided", async () => {
    const { values } = mockDbWith({ insertReturning: [INSERTED_ROW] });

    await createEmailMessageInternal({
      organizationId: "org_001",
      fromAddress: "sender@esiray.test",
      toAddresses: ["recipient@example.com"],
    });

    expect(values).toHaveBeenCalledWith(expect.objectContaining({ isTest: false }));
  });

  it("stores a future send as status scheduled so the due job and cancel action see it", async () => {
    const { values } = mockDbWith({ insertReturning: [INSERTED_ROW] });
    const scheduledAt = "2026-11-01T12:00:00.000Z";

    await createEmailMessageInternal({
      organizationId: "org_001",
      fromAddress: "sender@esiray.test",
      toAddresses: ["recipient@example.com"],
      scheduledAt,
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ status: "scheduled", scheduledAt }),
    );
  });

  it("stores an immediate send as status queued", async () => {
    const { values } = mockDbWith({ insertReturning: [INSERTED_ROW] });

    await createEmailMessageInternal({
      organizationId: "org_001",
      fromAddress: "sender@esiray.test",
      toAddresses: ["recipient@example.com"],
    });

    expect(values).toHaveBeenCalledWith(expect.objectContaining({ status: "queued" }));
  });

  it("returns existing row when idempotency key already used", async () => {
    mockDbWith({ selectResults: [[INSERTED_ROW]] });

    const result = await createEmailMessageInternal({
      organizationId: "org_001",
      fromAddress: "sender@esiray.test",
      toAddresses: ["a@example.com"],
      idempotencyKey: "idem-1",
    });

    expect(result).toEqual(INSERTED_ROW);
  });

  it("inserts when idempotency key is new (select returns empty)", async () => {
    const { values } = mockDbWith({
      selectResults: [[]],
      insertReturning: [INSERTED_ROW],
    });

    const result = await createEmailMessageInternal({
      organizationId: "org_001",
      fromAddress: "sender@esiray.test",
      toAddresses: ["a@example.com"],
      idempotencyKey: "idem-new",
    });

    expect(values).toHaveBeenCalled();
    expect(result).toEqual(INSERTED_ROW);
  });

  it("throws when insert returns no row", async () => {
    mockDbWith({ insertReturning: [] });
    await expect(
      createEmailMessageInternal({
        organizationId: "org_001",
        fromAddress: "a@b.c",
        toAddresses: ["x@y.z"],
      }),
    ).rejects.toThrow("Failed to create email message");
  });
});

describe("createSendAttemptInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("inserts attempt with defaults", async () => {
    const { values } = mockDbWith({ insertReturning: [SEND_ATTEMPT_ROW] });
    const result = await createSendAttemptInternal({
      emailMessageId: "msg_1",
      attemptNumber: 1,
      status: "success",
    });
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        emailMessageId: "msg_1",
        attemptNumber: 1,
        costMicros: "0",
        providerMessageId: null,
      }),
    );
    expect(result).toEqual(SEND_ATTEMPT_ROW);
  });

  it("maps optional fields when provided", async () => {
    const { values } = mockDbWith({ insertReturning: [SEND_ATTEMPT_ROW] });
    await createSendAttemptInternal({
      emailMessageId: "msg_1",
      emailProviderId: "ep_1",
      attemptNumber: 2,
      status: "failed",
      providerMessageId: "pm",
      errorCode: "429",
      errorMessage: "rate limited",
      latencyMs: 50,
      costMicros: "100",
    });
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "failed",
        errorCode: "429",
        latencyMs: 50,
      }),
    );
  });

  it("throws when returning is empty", async () => {
    mockDbWith({ insertReturning: [] });
    await expect(
      createSendAttemptInternal({
        emailMessageId: "m",
        attemptNumber: 1,
        status: "failed",
      }),
    ).rejects.toThrow("Failed to create send attempt");
  });
});

describe("updateProviderHealthInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("applies only defined update fields", async () => {
    const { set } = mockDbWith({ updateReturning: [HEALTH_ROW] });
    const result = await updateProviderHealthInternal("ep_1", {
      status: "degraded",
      consecutiveFailures: 3,
    });
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ status: "degraded", consecutiveFailures: 3 }),
    );
    expect(result).toEqual(HEALTH_ROW);
  });

  it("defaults updatedAt when no update fields are provided", async () => {
    const { set } = mockDbWith({ updateReturning: [HEALTH_ROW] });
    await updateProviderHealthInternal("ep_1", {});
    const arg = set.mock.calls[0]![0] as Record<string, unknown>;
    expect(arg.updatedAt).toBeDefined();
    expect(Object.keys(arg)).toEqual(["updatedAt"]);
  });

  it("inserts a fresh health row when none exists (upsert)", async () => {
    const { values } = mockDbWith({ updateReturning: [], insertReturning: [HEALTH_ROW] });

    const result = await updateProviderHealthInternal("ep_missing", {
      status: "down",
      consecutiveFailures: 5,
    });

    expect(result).toEqual(HEALTH_ROW);
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        emailProviderId: "ep_missing",
        status: "down",
        consecutiveFailures: 5,
      }),
    );
  });
});

describe("createProviderEventInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("claims the event and stores its identity", async () => {
    const { values } = mockDbWith({ insertReturning: [EVENT_ROW] });
    const result = await createProviderEventInternal({
      emailMessageId: "msg_1",
      eventType: "delivered",
      occurredAt: new Date().toISOString(),
      recipient: "Recipient@Example.com",
    });
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        sendAttemptId: null,
        rawPayload: null,
        recipient: "recipient@example.com",
        providerEventId: "",
        dedupeKey: expect.stringContaining("recipient:recipient@example.com"),
      }),
    );
    expect(result).toEqual({ event: EVENT_ROW, inserted: true });
  });

  it("uses the provider event id as the identity when the provider has one", async () => {
    const { values } = mockDbWith({ insertReturning: [EVENT_ROW] });
    await createProviderEventInternal({
      emailMessageId: "msg_1",
      sendAttemptId: "sa_1",
      eventType: "delivered",
      occurredAt: new Date().toISOString(),
      recipient: "recipient@example.com",
      providerEventId: "evt_provider_1",
    });
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        providerEventId: "evt_provider_1",
        dedupeKey: expect.stringContaining("id:evt_provider_1"),
      }),
    );
  });

  it("returns the stored event when the delivery is a duplicate", async () => {
    mockDbWith({ insertReturning: [], selectResults: [[EVENT_ROW]] });
    const result = await createProviderEventInternal({
      emailMessageId: "msg_1",
      eventType: "delivered",
      occurredAt: new Date().toISOString(),
      recipient: "recipient@example.com",
    });
    expect(result).toEqual({ event: EVENT_ROW, inserted: false });
  });

  it("throws when a conflicting insert yields no stored event", async () => {
    mockDbWith({ insertReturning: [], selectResults: [[]] });
    await expect(
      createProviderEventInternal({
        emailMessageId: "m",
        eventType: "bounced",
        occurredAt: new Date().toISOString(),
      }),
    ).rejects.toThrow("Failed to claim provider event");
  });
});

describe("createSuppressionInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns null when the address is already suppressed (conflict)", async () => {
    mockDbWith({ insertReturning: [] });
    const result = await createSuppressionInternal({
      organizationId: "org_1",
      emailAddress: "  User@Example.COM ",
      reason: "bounced",
    });
    expect(result).toBeNull();
  });

  it("inserts trimmed lowercase email", async () => {
    const { values } = mockDbWith({
      insertReturning: [SUPPRESSION_ROW],
    });
    const result = await createSuppressionInternal({
      organizationId: "org_1",
      emailAddress: "  User@Example.COM ",
      reason: "bounced",
      note: "from webhook",
    });
    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        emailAddress: "user@example.com",
        reason: "bounced",
        note: "from webhook",
      }),
    );
    expect(result).toEqual(SUPPRESSION_ROW);
  });

  it("returns null when insert returns empty", async () => {
    mockDbWith({ insertReturning: [] });
    const result = await createSuppressionInternal({
      organizationId: "org_1",
      emailAddress: "a@b.c",
      reason: "complained",
    });
    expect(result).toBeNull();
  });
});

describe("checkSuppressions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns empty array for empty input", async () => {
    await expect(checkSuppressions("org", [])).resolves.toEqual([]);
  });

  it("returns matched suppressions for normalized, deduplicated recipients in one query", async () => {
    mockDbWith({
      selectResults: [
        [
          { emailAddress: "a@b.c", reason: "hard_bounce" },
          { emailAddress: "c@d.e", reason: "complaint" },
        ],
      ],
    });

    const result = await checkSuppressions("org", ["A@B.C", "a@b.c", "ok@example.com", "C@d.e"]);

    expect(result).toEqual([
      { emailAddress: "a@b.c", reason: "hard_bounce" },
      { emailAddress: "c@d.e", reason: "complaint" },
    ]);
  });
});

describe("updateEmailMessageInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("applies defined fields and returns updated row", async () => {
    const { set } = mockDbWith({ updateReturning: [INSERTED_ROW] });
    const result = await updateEmailMessageInternal("msg_001", {
      status: "delivered",
      attemptCount: 2,
      totalCostMicros: "800",
      completedAt: new Date().toISOString(),
      finalProviderId: "ep_1",
    });
    expect(set).toHaveBeenCalledWith(
      expect.objectContaining({ status: "delivered", attemptCount: 2 }),
    );
    expect(result).toEqual(INSERTED_ROW);
  });

  it("throws when message not found", async () => {
    mockDbWith({ updateReturning: [] });
    await expect(updateEmailMessageInternal("missing", { status: "failed" })).rejects.toThrow(
      "Failed to update email message",
    );
  });
});

describe("incrementUsageInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("performs a single atomic upsert keyed by (organizationId, periodStart)", async () => {
    const { values, onConflictDoUpdate } = mockDbWith({
      selectResults: [[]],
      insertReturning: [{}],
    });

    await incrementUsageInternal("org_1", "400", 1);

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_1",
        emailsSent: 1,
        totalCostMicros: "400",
        planIncludedVolume: FREE_PLAN_INCLUDED_VOLUME,
        overageCount: 0,
      }),
    );
    expect(onConflictDoUpdate).toHaveBeenCalledTimes(1);
    const conflict = onConflictDoUpdate.mock.calls[0]?.[0] as {
      target: unknown[];
      set: Record<string, unknown>;
    };
    expect(conflict.target).toHaveLength(2);
    expect(conflict.set.updatedAt).toEqual(expect.any(String));
    expect(conflict.set.planIncludedVolume).toBe(FREE_PLAN_INCLUDED_VOLUME);
  });

  it("books one unit per recipient", async () => {
    const { values } = mockDbWith({
      selectResults: [[]],
      insertReturning: [{}],
    });

    await incrementUsageInternal("org_1", "20000", 50);

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({ emailsSent: 50, totalCostMicros: "20000" }),
    );
  });

  it("issues exactly one insert — concurrency is handled by the conflict clause", async () => {
    const { values } = mockDbWith({
      selectResults: [[]],
      insertReturning: [{}],
    });

    await incrementUsageInternal("org_1", "1", 1);

    expect(values).toHaveBeenCalledTimes(1);
  });

  it("books the entitled plan volume instead of the Free default", async () => {
    const { values } = mockDbWith({
      selectResults: [[{ subscription: { id: "sub_1" }, plan: { includedVolume: 50000 } }]],
      insertReturning: [{}],
    });

    await incrementUsageInternal("org_1", "400", 1);

    expect(values).toHaveBeenCalledWith(expect.objectContaining({ planIncludedVolume: 50000 }));
  });
});

describe("isFromDomainRegistered", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns true when the from domain is registered for the org", async () => {
    mockDbWith({ selectResults: [[{ id: "sd_1" }]] });

    await expect(isFromDomainRegistered("org_1", "Sender@Resend.Test")).resolves.toBe(true);
  });

  it("returns false when the domain is not registered", async () => {
    mockDbWith({ selectResults: [[]] });

    await expect(isFromDomainRegistered("org_1", "sender@unknown.test")).resolves.toBe(false);
  });

  it("returns false for a malformed from address without querying", async () => {
    const { values } = mockDbWith({ selectResults: [[]] });

    await expect(isFromDomainRegistered("org_1", "not-an-email")).resolves.toBe(false);
    expect(values).not.toHaveBeenCalled();
  });
});

describe("claimMessageForProcessingInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("returns the claimed message when the status flip succeeds", async () => {
    const { set } = mockDbWith({ updateReturning: [{ ...INSERTED_ROW, status: "sending" }] });

    const result = await claimMessageForProcessingInternal("msg_001");

    expect(set).toHaveBeenCalledWith({ status: "sending" });
    expect(result).toMatchObject({ id: "msg_001", status: "sending" });
  });

  it("returns null when the message was already claimed", async () => {
    mockDbWith({ updateReturning: [] });

    await expect(claimMessageForProcessingInternal("msg_001")).resolves.toBeNull();
  });
});

describe("createAuditLogInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("inserts the audit row and stringifies metadata", async () => {
    const { values } = mockDbWith({ insertReturning: [AUDIT_LOG_ROW] });

    const result = await createAuditLogInternal({
      organizationId: "org_001",
      actorType: "user",
      actorUserId: "user_1",
      action: "provider.connected",
      targetType: "email_provider",
      targetId: "ep_001",
      metadata: { providerId: "resend" },
      ipAddress: "203.0.113.7",
      userAgent: "Mozilla/5.0",
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org_001",
        actorType: "user",
        actorUserId: "user_1",
        actorApiKeyId: null,
        action: "provider.connected",
        targetType: "email_provider",
        targetId: "ep_001",
        metadata: '{"providerId":"resend"}',
        ipAddress: "203.0.113.7",
        userAgent: "Mozilla/5.0",
      }),
    );
    expect(result).toEqual(AUDIT_LOG_ROW);
  });

  it("defaults nullable fields to null and metadata to an empty object", async () => {
    const { values } = mockDbWith({ insertReturning: [AUDIT_LOG_ROW] });

    await createAuditLogInternal({
      organizationId: "org_001",
      actorType: "system",
      action: "billing.checkout_started",
    });

    expect(values).toHaveBeenCalledWith(
      expect.objectContaining({
        actorUserId: null,
        actorApiKeyId: null,
        targetType: null,
        targetId: null,
        metadata: "{}",
        ipAddress: null,
        userAgent: null,
      }),
    );
  });

  it("throws when the insert returns no row", async () => {
    mockDbWith({ insertReturning: [] });

    await expect(
      createAuditLogInternal({
        organizationId: "org_001",
        actorType: "user",
        action: "provider.updated",
      }),
    ).rejects.toThrow("Failed to create audit log");
  });
});

describe("createOrGetEmailMessageInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("replays with retry=true when the idempotency key already has a stored message", async () => {
    const existing = {
      ...INSERTED_ROW,
      id: "msg_existing",
      idempotencyKey: "invoice-42-retry-1",
    };
    const { values } = mockDbWith({ selectResults: [[existing]] });

    const result = await createOrGetEmailMessageInternal({
      organizationId: "org_001",
      apiKeyId: undefined,
      idempotencyKey: "invoice-42-retry-1",
      fromAddress: "sender@esiray.test",
      toAddresses: ["recipient@example.com"],
    });

    expect(result.retry).toBe(true);
    expect(result.message.id).toBe("msg_existing");
    expect(values).not.toHaveBeenCalled();
  });

  it("inserts with retry=false for a fresh idempotency key", async () => {
    mockDbWith({ selectResults: [[]], insertReturning: [INSERTED_ROW] });

    const result = await createOrGetEmailMessageInternal({
      organizationId: "org_001",
      apiKeyId: undefined,
      idempotencyKey: "invoice-42-fresh",
      fromAddress: "sender@esiray.test",
      toAddresses: ["recipient@example.com"],
    });

    expect(result.retry).toBe(false);
    expect(result.message.id).toBe("msg_001");
  });

  it("falls back to the stored row when a concurrent insert wins the race", async () => {
    const existing = {
      ...INSERTED_ROW,
      id: "msg_raced",
      idempotencyKey: "invoice-42-race",
    };
    mockDbWith({
      selectResults: [[], [existing]],
      insertReturning: [],
      rejectInsert: true,
    });

    const result = await createOrGetEmailMessageInternal({
      organizationId: "org_001",
      apiKeyId: undefined,
      idempotencyKey: "invoice-42-race",
      fromAddress: "sender@esiray.test",
      toAddresses: ["recipient@example.com"],
    });

    expect(result.retry).toBe(true);
    expect(result.message.id).toBe("msg_raced");
  });
});

describe("fetchStoredSendOutcomeInternal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  function joinedRow(
    attempt: Partial<SendAttempt>,
    providerSlug: string | null,
    providerName: string | null,
  ): Record<string, unknown> {
    return {
      attempt: {
        ...SEND_ATTEMPT_ROW,
        status: "success",
        ...attempt,
      },
      providerSlug,
      providerName,
    };
  }

  it("replays the delivered outcome with the successful provider diagnostics", async () => {
    const message = {
      ...INSERTED_ROW,
      id: "msg_retry_1",
      status: "delivered",
      totalCostMicros: "400",
    };
    mockDbWith({
      selectResults: [
        [message],
        [
          joinedRow({ attemptNumber: 1, latencyMs: 120 }, "resend", "Resend Prod"),
          joinedRow(
            {
              attemptNumber: 2,
              latencyMs: 125,
              status: "failed",
              errorCode: "HTTP_429",
              errorMessage: "Rate limited",
            },
            "brevo",
            "Brevo Prod",
          ),
        ],
      ],
    });

    const outcome = await fetchStoredSendOutcomeInternal("msg_retry_1");

    expect(outcome).toMatchObject({
      status: "delivered",
      providerSlug: "resend",
      providerName: "Resend Prod",
      providerMessageId: "pm_1",
      costMicros: "400",
      latencyMs: 245,
    });
    expect(outcome?.failures).toHaveLength(1);
    expect(outcome?.failures[0]).toMatchObject({
      providerSlug: "brevo",
      providerName: "Brevo Prod",
      errorCode: "HTTP_429",
    });
    expect(outcome?.error).toBeUndefined();
  });

  it("returns null when the message row no longer exists", async () => {
    mockDbWith({ selectResults: [[]] });

    const outcome = await fetchStoredSendOutcomeInternal("msg_gone");

    expect(outcome).toBeNull();
  });

  it("surfaces the original-outcome error text for an all-providers-failed retry", async () => {
    const message = {
      ...INSERTED_ROW,
      id: "msg_retry_2",
      status: "all_providers_failed",
      totalCostMicros: "400",
    };
    mockDbWith({
      selectResults: [
        [message],
        [
          joinedRow(
            {
              attemptNumber: 1,
              latencyMs: 712,
              status: "failed",
              errorCode: "application_error",
              errorMessage: "HTTP 500: Application error",
            },
            "resend",
            "Resend Prod",
          ),
        ],
      ],
    });

    const outcome = await fetchStoredSendOutcomeInternal("msg_retry_2");

    expect(outcome?.status).toBe("all_providers_failed");
    expect(outcome?.providerSlug).toBeNull();
    expect(outcome?.providerMessageId).toBeNull();
    expect(outcome?.error).toBe(
      "Original send outcome — resend (Resend Prod): application_error — HTTP 500: Application error",
    );
    expect(outcome?.failures).toHaveLength(1);
  });
});

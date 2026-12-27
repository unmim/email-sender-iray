import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/ai/generation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/generation")>()),
  generateAiText: vi.fn(),
}));

vi.mock("@/lib/ai/automation-records", () => ({
  findPendingExecution: vi.fn(),
  insertExecution: vi.fn(),
  updateExecutionStatus: vi.fn(),
}));

vi.mock("@/lib/send-engine", () => ({ processMessage: vi.fn() }));
vi.mock("@/lib/email-content", () => ({
  resolveEmailTemplate: vi.fn(),
  renderEmailContent: vi.fn(),
}));
vi.mock("@/lib/services/db", () => ({ createAuditLogInternal: vi.fn() }));

import {
  findPendingExecution,
  insertExecution,
  updateExecutionStatus,
} from "@/lib/ai/automation-records";
import { generateAiText } from "@/lib/ai/generation";
import type { AiGenerationOutcome, AiGenerationRequest } from "@/lib/ai/generation";
import { AiQuotaError } from "@/lib/ai/quota";
import { processMessage } from "@/lib/send-engine";
import { renderEmailContent, resolveEmailTemplate } from "@/lib/email-content";
import { createAuditLogInternal } from "@/lib/services/db";
import { aiSettings, organizations, recipientProfiles } from "@/lib/db/schema";
import {
  automationIdempotencyKey,
  deliverGeneratedContent,
  runAiAutomationOccurrence,
} from "@/lib/ai/automation-runner";
import { AiProviderError, EMPTY_AI_USAGE } from "@/lib/ai/types";
import type { D1Db } from "@/lib/db/d1-client";
import type { EmailSchedule, RecipientProfile } from "@/lib/db/schema";

const ORGANIZATION_ID = "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const SCHEDULE_ID = "schedule_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const PROFILE_ID = "profile_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const EXECUTION_ID = "exec_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const MESSAGE_ID = "message_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const OCCURRENCE_AT = "2026-11-10T09:00:00.000Z";
const GENERATED_TEXT = "Subject: Weekly update\n\nHello from ESIray.";
const BUILTIN_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
const GEMINI_MODEL = "gemini-3.5-flash-lite";

const mockedFindPending = vi.mocked(findPendingExecution);
const mockedInsertExecution = vi.mocked(insertExecution);
const mockedUpdateExecutionStatus = vi.mocked(updateExecutionStatus);
const mockedGenerate = vi.mocked(generateAiText);
const mockedProcessMessage = vi.mocked(processMessage);
const mockedResolveTemplate = vi.mocked(resolveEmailTemplate);
const mockedRenderContent = vi.mocked(renderEmailContent);
const mockedAudit = vi.mocked(createAuditLogInternal);

type QueryNode = Record<string, unknown> & {
  then: (resolve: (value: unknown) => unknown) => unknown;
};

interface FakeDbOptions {
  settings?: unknown[];
  profiles?: unknown[];
  organizations?: unknown[];
  insertedMessages?: unknown[];
}

interface FakeDb {
  db: D1Db;
  insertNode: QueryNode;
  from: ReturnType<typeof vi.fn>;
}

const QUERY_METHODS = ["where", "limit", "values", "returning", "set"];

function createDb(options: FakeDbOptions = {}): FakeDb {
  const rowsByTable = new Map<unknown, unknown[]>([
    [aiSettings, options.settings ?? [settingsRow()]],
    [recipientProfiles, options.profiles ?? [PROFILE]],
    [organizations, options.organizations ?? [{ name: "Acme" }]],
  ]);

  const makeNode = (resolveRows: () => unknown[]): QueryNode => {
    const node: Record<string, unknown> = {};
    for (const method of QUERY_METHODS) {
      node[method] = vi.fn(() => node);
    }
    node.then = (resolve: (value: unknown) => unknown) => resolve(resolveRows());
    return node as QueryNode;
  };

  const from = vi.fn((table: unknown) => makeNode(() => rowsByTable.get(table) ?? []));
  const select = vi.fn((_fields?: unknown) => ({ from }));
  const insertNode = makeNode(() => options.insertedMessages ?? [{ id: MESSAGE_ID }]);

  return {
    db: {
      select,
      insert: vi.fn((_table?: unknown) => insertNode),
      update: vi.fn((_table?: unknown) => makeNode(() => [])),
    } as unknown as D1Db,
    insertNode,
    from,
  };
}

function calledWith(node: QueryNode, method: string, index = 0): unknown {
  const spy = node[method] as ReturnType<typeof vi.fn>;
  return spy.mock.calls[index]?.[0];
}

const SCHEDULE: EmailSchedule = {
  id: SCHEDULE_ID,
  organizationId: ORGANIZATION_ID,
  name: "Weekly digest",
  description: null,
  cronExpression: "0 9 * * 1",
  timeZone: "UTC",
  fromAddress: "news@acme.dev",
  toAddresses: JSON.stringify(["subscriber@example.com"]),
  subject: "Weekly digest",
  htmlBody: null,
  textBody: null,
  replyToAddress: null,
  tag: null,
  templateId: null,
  emailProviderId: null,
  recipientProfileId: PROFILE_ID,
  aiEnabled: true,
  aiProvider: "builtin",
  aiMode: "allow",
  aiContextFields: JSON.stringify(["purpose", "tone"]),
  aiInstruction: "Write a short weekly update.",
  status: "active",
  nextRunAt: OCCURRENCE_AT,
  lastRunAt: null,
  lastRunStatus: null,
  lastRunError: null,
  runCount: 0,
  maxRuns: null,
  isTest: false,
  metadata: "{}",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

const PROFILE: RecipientProfile = {
  id: PROFILE_ID,
  organizationId: ORGANIZATION_ID,
  name: "Acme subscribers",
  purpose: "Product updates for existing customers",
  preferences: "Short emails, one call to action",
  tone: "Warm and concise",
  instructions: "Never promise a release date",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
};

function settingsRow(
  overrides: Partial<{
    mode: string;
    provider: string;
    model: string | null;
    fallbackModels: string;
    allowedProfileIds: string;
  }> = {},
) {
  return {
    mode: "allow",
    provider: "builtin",
    model: BUILTIN_MODEL,
    fallbackModels: "[]",
    allowedProfileIds: JSON.stringify([PROFILE_ID]),
    ...overrides,
  };
}

function outcome(overrides: Partial<AiGenerationOutcome> = {}): AiGenerationOutcome {
  return {
    result: {
      text: GENERATED_TEXT,
      provider: "builtin",
      model: BUILTIN_MODEL,
      usage: EMPTY_AI_USAGE,
      latencyMs: 12,
      requestId: null,
      finishReason: null,
    },
    attempts: [
      {
        provider: "builtin",
        model: BUILTIN_MODEL,
        outcome: "succeeded",
        code: null,
        latencyMs: 12,
      },
    ],
    fallbackUsed: false,
    attachmentCount: 0,
    ...overrides,
  };
}

function lastRequest(): AiGenerationRequest {
  const call = mockedGenerate.mock.calls.at(-1);
  if (!call) throw new Error("generateAiText was not called");
  return call[1];
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedFindPending.mockResolvedValue(null);
  mockedInsertExecution.mockResolvedValue({
    id: EXECUTION_ID,
    organizationId: ORGANIZATION_ID,
    scheduleId: SCHEDULE_ID,
    occurrenceAt: OCCURRENCE_AT,
    status: "generating",
    subject: null,
    body: null,
    aiProvider: null,
    aiModel: null,
    contextFields: "[]",
    error: null,
    messageId: null,
    approvedAt: null,
    approvedByUserId: null,
    createdAt: "2026-11-10T09:00:00.000Z",
    updatedAt: "2026-11-10T09:00:00.000Z",
  });
  mockedGenerate.mockResolvedValue(outcome());
  mockedProcessMessage.mockResolvedValue({ status: "delivered" });
  mockedResolveTemplate.mockResolvedValue({
    id: "system_default",
    htmlBody: "<p>{{content}}</p>",
    textBody: "{{content}}",
  });
  mockedRenderContent.mockReturnValue({
    templateId: "system_default",
    htmlBody: "<p>Hello from ESIray.</p>",
    textBody: "Hello from ESIray.",
  });
  mockedAudit.mockResolvedValue(undefined as never);
});

describe("automationIdempotencyKey", () => {
  it("derives the same key for the same occurrence of the same schedule", () => {
    expect(automationIdempotencyKey(SCHEDULE_ID, OCCURRENCE_AT)).toBe(
      `ai_${SCHEDULE_ID}_${OCCURRENCE_AT}`,
    );
    expect(automationIdempotencyKey(SCHEDULE_ID, OCCURRENCE_AT)).toBe(
      automationIdempotencyKey(SCHEDULE_ID, OCCURRENCE_AT),
    );
  });

  it("separates different occurrences of the same schedule", () => {
    expect(automationIdempotencyKey(SCHEDULE_ID, OCCURRENCE_AT)).not.toBe(
      automationIdempotencyKey(SCHEDULE_ID, "2026-11-17T09:00:00.000Z"),
    );
  });
});

describe("runAiAutomationOccurrence (delivery)", () => {
  it("sends automatically when the organization and the automation both allow it", async () => {
    const { db, insertNode } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result).toEqual({ outcome: "sent", executionId: EXECUTION_ID, error: null });
    expect(mockedProcessMessage).toHaveBeenCalledWith(MESSAGE_ID);
    expect(calledWith(insertNode, "values")).toMatchObject({
      idempotencyKey: automationIdempotencyKey(SCHEDULE_ID, OCCURRENCE_AT),
      scheduleId: SCHEDULE_ID,
      fromAddress: "news@acme.dev",
      toAddresses: JSON.stringify(["subscriber@example.com"]),
      status: "queued",
    });
    expect(mockedUpdateExecutionStatus).toHaveBeenCalledWith(
      db,
      EXECUTION_ID,
      "sent",
      expect.objectContaining({
        messageId: MESSAGE_ID,
        aiProvider: "builtin",
        aiModel: BUILTIN_MODEL,
      }),
    );
  });

  it("only shares the profile fields the automation selected", async () => {
    const { db } = createDb();

    await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    const prompt = lastRequest()
      .messages.map((message) => message.content)
      .join("\n");
    expect(prompt).toContain("Warm and concise");
    expect(prompt).toContain("Product updates for existing customers");
    expect(prompt).not.toContain("Never promise a release date");
  });

  it("waits for approval when the automation asks, without sending anything", async () => {
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(
      db,
      { ...SCHEDULE, aiMode: "ask" },
      OCCURRENCE_AT,
    );

    expect(result).toEqual({
      outcome: "pending_approval",
      executionId: EXECUTION_ID,
      error: null,
    });
    expect(mockedProcessMessage).not.toHaveBeenCalled();
    expect(mockedUpdateExecutionStatus).toHaveBeenCalledWith(
      db,
      EXECUTION_ID,
      "pending_approval",
      expect.objectContaining({
        subject: "Weekly update",
        body: "Hello from ESIray.",
        aiProvider: "builtin",
        aiModel: BUILTIN_MODEL,
      }),
    );
  });

  it("waits for approval when the organization asks, even if the automation allows it", async () => {
    const { db } = createDb({ settings: [settingsRow({ mode: "ask" })] });

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("pending_approval");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("records an ambiguous provider outcome as pending reconciliation", async () => {
    mockedProcessMessage.mockResolvedValue({ status: "pending_reconciliation" });
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("pending_reconciliation");
    expect(result.error).toContain("awaiting reconciliation");
  });

  it("records a provider send failure", async () => {
    mockedProcessMessage.mockResolvedValue({
      status: "all_providers_failed",
      error: "All providers failed",
    });
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("failed");
    expect(result.error).toBe("All providers failed");
  });

  it("does not fail the occurrence when the audit trail cannot be written", async () => {
    mockedAudit.mockRejectedValue(new Error("audit table locked"));
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("sent");
  });
});

describe("runAiAutomationOccurrence (provider resolution)", () => {
  it("uses the organization model and forwards its fallbacks", async () => {
    mockGeneratedOutcome();
    const { db } = createDb({
      settings: [
        settingsRow({
          provider: "openai",
          model: "gpt-6.1-terra",
          fallbackModels: JSON.stringify([
            { provider: "openai", model: "gpt-6-luna" },
            { provider: "google-gemini", model: GEMINI_MODEL },
          ]),
        }),
      ],
    });

    await runAiAutomationOccurrence(db, { ...SCHEDULE, aiProvider: "openai" }, OCCURRENCE_AT);

    const request = lastRequest();
    expect(request.organizationId).toBe(ORGANIZATION_ID);
    expect(request.primary).toEqual({ provider: "openai", model: "gpt-6.1-terra" });
    expect(request.fallbacks).toEqual([{ provider: "google-gemini", model: GEMINI_MODEL }]);
  });

  it("resolves the override provider's default model and drops its own fallbacks", async () => {
    mockGeneratedOutcome({ result: { ...outcome().result, provider: "builtin" } });
    const { db } = createDb({
      settings: [
        settingsRow({
          provider: "openai",
          model: "gpt-6.1-terra",
          fallbackModels: JSON.stringify([
            { provider: "openai", model: "gpt-6-luna" },
            { provider: "google-gemini", model: GEMINI_MODEL },
          ]),
        }),
      ],
    });

    await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    const request = lastRequest();
    expect(request.primary).toEqual({ provider: "builtin", model: BUILTIN_MODEL });
    expect(request.fallbacks).toEqual([
      { provider: "openai", model: "gpt-6-luna" },
      { provider: "google-gemini", model: GEMINI_MODEL },
    ]);
  });

  it("records the provider and model that actually answered", async () => {
    mockGeneratedOutcome({
      result: {
        text: GENERATED_TEXT,
        provider: "google-gemini",
        model: GEMINI_MODEL,
        usage: EMPTY_AI_USAGE,
        latencyMs: 21,
        requestId: null,
        finishReason: "STOP",
      },
      attempts: [
        {
          provider: "openai",
          model: "gpt-6-luna",
          outcome: "failed",
          code: "RATE_LIMITED",
          latencyMs: 8,
        },
        {
          provider: "google-gemini",
          model: GEMINI_MODEL,
          outcome: "succeeded",
          code: null,
          latencyMs: 21,
        },
      ],
      fallbackUsed: true,
    });
    const { db } = createDb({
      settings: [
        settingsRow({
          provider: "openai",
          model: "gpt-6-luna",
          fallbackModels: JSON.stringify([{ provider: "google-gemini", model: GEMINI_MODEL }]),
        }),
      ],
    });

    await runAiAutomationOccurrence(db, { ...SCHEDULE, aiProvider: "openai" }, OCCURRENCE_AT);

    expect(mockedUpdateExecutionStatus).toHaveBeenCalledWith(
      db,
      EXECUTION_ID,
      "sent",
      expect.objectContaining({ aiProvider: "google-gemini", aiModel: GEMINI_MODEL }),
    );
    const audit = mockedAudit.mock.calls[0]?.[0] as {
      action: string;
      metadata: Record<string, unknown>;
    };
    expect(audit.action).toBe("ai_automation.occurrence_sent");
    expect(audit.metadata).toMatchObject({
      provider: "google-gemini",
      model: GEMINI_MODEL,
      fallbackUsed: true,
      attemptCount: 2,
      executionId: EXECUTION_ID,
    });
  });
});

describe("runAiAutomationOccurrence (policy gates)", () => {
  it("records a visible failure when the organization disabled AI", async () => {
    const { db } = createDb({
      settings: [settingsRow({ mode: "disabled", allowedProfileIds: "[]" })],
    });

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("failed");
    expect(mockedUpdateExecutionStatus).toHaveBeenCalledWith(db, EXECUTION_ID, "failed", {
      error: "AI assistance is disabled for this organization.",
    });
    expect(mockedGenerate).not.toHaveBeenCalled();
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("records a failure when the organization has no AI settings row", async () => {
    const { db } = createDb({ settings: [] });

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("failed");
    expect(result.error).toContain("disabled for this organization");
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("records a failure when the profile is not on the organization allowlist", async () => {
    const { db } = createDb({
      settings: [settingsRow({ allowedProfileIds: JSON.stringify(["other_profile"]) })],
    });

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("failed");
    expect(result.error).toContain("allowlist");
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("records a failure when the recipient profile no longer exists", async () => {
    const { db } = createDb({ profiles: [] });

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("failed");
    expect(result.error).toContain("no longer configured correctly");
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("records a failure when the automation has no recipient profile", async () => {
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(
      db,
      { ...SCHEDULE, recipientProfileId: null },
      OCCURRENCE_AT,
    );

    expect(result.outcome).toBe("failed");
    expect(result.error).toContain("no longer configured correctly");
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("records a failure when no profile field is approved for the model", async () => {
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(
      db,
      { ...SCHEDULE, aiContextFields: "[]" },
      OCCURRENCE_AT,
    );

    expect(result.outcome).toBe("failed");
    expect(result.error).toContain("no longer configured correctly");
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("records a failure when the configured provider has no model", async () => {
    const { db } = createDb({
      settings: [settingsRow({ provider: "retired-provider", model: null })],
    });

    const result = await runAiAutomationOccurrence(
      db,
      { ...SCHEDULE, aiProvider: null },
      OCCURRENCE_AT,
    );

    expect(result.outcome).toBe("failed");
    expect(result.error).toContain("no longer configured correctly");
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("skips the occurrence while an earlier one still waits for approval", async () => {
    mockedFindPending.mockResolvedValue({
      id: "exec_pending",
      organizationId: ORGANIZATION_ID,
      scheduleId: SCHEDULE_ID,
      occurrenceAt: "2026-11-03T09:00:00.000Z",
      status: "pending_approval",
      subject: "Earlier",
      body: "Earlier body",
      aiProvider: "builtin",
      aiModel: BUILTIN_MODEL,
      contextFields: "[]",
      error: null,
      messageId: null,
      approvedAt: null,
      approvedByUserId: null,
      createdAt: "2026-11-03T09:00:00.000Z",
      updatedAt: "2026-11-03T09:00:00.000Z",
    });
    const { db, from } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result).toEqual({
      outcome: "skipped",
      executionId: null,
      error: "An earlier occurrence is still waiting for approval.",
    });
    expect(mockedInsertExecution).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ occurrenceAt: OCCURRENCE_AT, status: "skipped" }),
    );
    expect(from).not.toHaveBeenCalled();
    expect(mockedGenerate).not.toHaveBeenCalled();
  });

  it("skips a repeated cron tick for an occurrence that already exists", async () => {
    mockedInsertExecution.mockResolvedValue(null);
    const { db, from } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result).toEqual({
      outcome: "skipped",
      executionId: null,
      error: "This occurrence was already processed.",
    });
    expect(from).not.toHaveBeenCalled();
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });
});

describe("runAiAutomationOccurrence (generation failures)", () => {
  it("records the quota reason when generation is not permitted", async () => {
    mockedGenerate.mockRejectedValue(
      new AiQuotaError(
        "TOO_FREQUENT",
        45,
        "AI requests are too frequent. Try again in 45 seconds.",
      ),
    );
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("failed");
    expect(result.error).toContain("too frequent");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("records the provider reason when every attempt failed", async () => {
    mockedGenerate.mockRejectedValue(
      new AiProviderError(
        "AUTH_FAILED",
        "The API key for OpenAI was rejected. Replace it in Settings.",
      ),
    );
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("failed");
    expect(result.error).toContain("rejected");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("validates the generated draft inside the orchestrator boundary", async () => {
    mockedGenerate.mockImplementation(async (_db, request) => {
      expect(() => request.validateOutput?.("no subject here")).toThrow(AiProviderError);
      return outcome();
    });
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("sent");
  });

  it("fails without sending when the provider returns an unusable draft", async () => {
    mockedGenerate.mockRejectedValue(
      new AiProviderError("MALFORMED", "The model returned no subject line"),
    );
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("failed");
    expect(result.error).toContain("subject");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });

  it("reports unexpected orchestrator exceptions generically", async () => {
    mockedGenerate.mockRejectedValue(new TypeError("x is not a function"));
    const { db } = createDb();

    const result = await runAiAutomationOccurrence(db, SCHEDULE, OCCURRENCE_AT);

    expect(result.outcome).toBe("failed");
    expect(result.error).toBe("The AI provider returned an unusable response.");
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });
});

describe("deliverGeneratedContent", () => {
  it("falls back to an empty organization name when the organization is missing", async () => {
    const { db } = createDb({ organizations: [] });

    await deliverGeneratedContent(
      db,
      SCHEDULE,
      { subject: "Weekly update", body: "Hello" },
      { occurrenceAt: OCCURRENCE_AT, idempotencyKey: "key_01" },
    );

    expect(mockedRenderContent).toHaveBeenCalledWith(
      expect.anything(),
      null,
      "Hello",
      expect.objectContaining({ name: "", company: "" }),
    );
  });

  it("fails without sending when the message row cannot be created", async () => {
    const { db } = createDb({ insertedMessages: [] });

    const result = await deliverGeneratedContent(
      db,
      SCHEDULE,
      { subject: "Weekly update", body: "Hello" },
      { occurrenceAt: OCCURRENCE_AT, idempotencyKey: "key_01" },
    );

    expect(result).toEqual({
      status: "failed",
      messageId: null,
      error: "Failed to create the email message.",
    });
    expect(mockedProcessMessage).not.toHaveBeenCalled();
  });
});

function mockGeneratedOutcome(overrides: Partial<AiGenerationOutcome> = {}): void {
  mockedGenerate.mockResolvedValue(outcome(overrides));
}

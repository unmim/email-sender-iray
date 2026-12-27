import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/plan-limits", () => ({ getOrgPlanLimits: vi.fn() }));
vi.mock("@/lib/ai", () => ({ getAiAdapter: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { getOrgPlanLimits } from "@/lib/plan-limits";
import { getAiAdapter } from "@/lib/ai";
import { assertAutomationConfigurable } from "@/actions/email-schedules/automation";
import type { PlanLimits } from "@/lib/plan-limits";
import type { AiAdapter } from "@/lib/ai/types";

const mockedGetDb = vi.mocked(getDb);
const mockedGetPlanLimits = vi.mocked(getOrgPlanLimits);
const mockedGetAdapter = vi.mocked(getAiAdapter);

const ORGANIZATION_ID = "org_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";
const PROFILE_ID = "profile_01HQ3ZK8M2N4P6R8T0V2W4X6Y8";

const COMPLETE_CONFIG = {
  aiEnabled: true,
  aiMode: "ask" as const,
  aiProvider: "builtin",
  aiContextFields: ["purpose" as const],
  aiInstruction: "Write a short update.",
  recipientProfileId: PROFILE_ID,
};

function mockDb(selects: unknown[][]): { db: { select: ReturnType<typeof vi.fn> } } {
  const queue = [...selects];
  const db = {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => queue.shift() ?? []),
        })),
      })),
    })),
  };
  mockedGetDb.mockReturnValue(db as unknown as ReturnType<typeof getDb>);
  return { db };
}

function adapter(overrides: Partial<AiAdapter> = {}): AiAdapter {
  return {
    slug: "builtin",
    displayName: "ESIray built-in",
    requiresOwnCredentials: false,
    generateText: vi.fn(),
    ...overrides,
  } as AiAdapter;
}

function planLimits(aiRequestsPerDay: number): PlanLimits {
  return { aiRequestsPerDay } as PlanLimits;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockedGetPlanLimits.mockResolvedValue(planLimits(50));
  mockedGetAdapter.mockReturnValue(adapter());
});

describe("assertAutomationConfigurable", () => {
  it("does no database work for a schedule that does not use AI", async () => {
    const { db } = mockDb([]);

    await expect(
      assertAutomationConfigurable(ORGANIZATION_ID, {
        aiEnabled: false,
        aiMode: "disabled",
        aiContextFields: [],
      }),
    ).resolves.toBeUndefined();

    expect(db.select).not.toHaveBeenCalled();
  });

  it("rejects an incomplete AI configuration without touching the database", async () => {
    const { db } = mockDb([]);

    await expect(
      assertAutomationConfigurable(ORGANIZATION_ID, { aiEnabled: true, aiMode: "ask" }),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });

    expect(db.select).not.toHaveBeenCalled();
  });

  it("rejects a recipient profile that belongs to another organization", async () => {
    mockDb([[]]);

    await expect(
      assertAutomationConfigurable(ORGANIZATION_ID, COMPLETE_CONFIG),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", statusCode: 400 });
  });

  it("rejects an organization with AI assistance disabled", async () => {
    mockDb([[{ id: PROFILE_ID }], []]);

    await expect(assertAutomationConfigurable(ORGANIZATION_ID, COMPLETE_CONFIG)).rejects.toThrow(
      /disabled for this organization/,
    );
  });

  it("rejects a profile that is not on the allowlist when the organization allows unattended AI", async () => {
    mockDb([
      [{ id: PROFILE_ID }],
      [{ mode: "allow", provider: "builtin", allowedProfileIds: JSON.stringify(["other"]) }],
    ]);

    await expect(
      assertAutomationConfigurable(ORGANIZATION_ID, { ...COMPLETE_CONFIG, aiMode: "allow" }),
    ).rejects.toThrow(/allowlist/);
  });

  it("rejects a personal-key provider without a stored key", async () => {
    mockedGetAdapter.mockReturnValue(
      adapter({
        slug: "google-gemini",
        displayName: "Google Gemini",
        requiresOwnCredentials: true,
      }),
    );
    mockDb([
      [{ id: PROFILE_ID }],
      [{ mode: "ask", provider: "builtin", allowedProfileIds: "[]" }],
      [],
    ]);

    await expect(
      assertAutomationConfigurable(ORGANIZATION_ID, {
        ...COMPLETE_CONFIG,
        aiProvider: "google-gemini",
      }),
    ).rejects.toThrow(/No personal API key/);
  });

  it("rejects a plan without AI requests", async () => {
    mockedGetPlanLimits.mockResolvedValue(planLimits(0));
    mockDb([[{ id: PROFILE_ID }], [{ mode: "ask", provider: "builtin", allowedProfileIds: "[]" }]]);

    await expect(assertAutomationConfigurable(ORGANIZATION_ID, COMPLETE_CONFIG)).rejects.toThrow(
      /not included in your plan/,
    );
  });

  it("accepts a complete configuration that the organization allows", async () => {
    mockDb([[{ id: PROFILE_ID }], [{ mode: "ask", provider: "builtin", allowedProfileIds: "[]" }]]);

    await expect(
      assertAutomationConfigurable(ORGANIZATION_ID, COMPLETE_CONFIG),
    ).resolves.toBeUndefined();

    expect(mockedGetPlanLimits).toHaveBeenCalledWith(ORGANIZATION_ID);
  });

  it("accepts an allowlisted profile when the organization allows unattended AI", async () => {
    mockDb([
      [{ id: PROFILE_ID }],
      [
        {
          mode: "allow",
          provider: "builtin",
          allowedProfileIds: JSON.stringify([PROFILE_ID]),
        },
      ],
    ]);

    await expect(
      assertAutomationConfigurable(ORGANIZATION_ID, { ...COMPLETE_CONFIG, aiMode: "allow" }),
    ).resolves.toBeUndefined();
  });
});

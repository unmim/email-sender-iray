import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/attachments/storage", () => ({ removeAttachmentObject: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { removeAttachmentObject } from "@/lib/attachments/storage";
import { aiSettings, profileAttachments } from "@/lib/db/schema";
import { parseAllowedProfileIds } from "@/actions/ai/shared";
import { deleteRecipientProfile } from "@/actions/recipient-profiles/delete";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedRemoveAttachmentObject = vi.mocked(removeAttachmentObject);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ADMIN = { role: "owner", userId: "user_1" } as unknown as Membership;

const PROFILE = {
  id: "rp_001",
  organizationId: "org_001",
  name: "Acme Ops",
  purpose: null,
  preferences: null,
  tone: null,
  instructions: null,
  createdAt: "2026-10-26T00:00:00.000Z",
  updatedAt: "2026-10-27T00:00:00.000Z",
};

let currentTable: unknown = null;

const whereMock = vi.fn(() => {
  const rows =
    currentTable === profileAttachments
      ? (currentAttachmentRows ?? [])
      : (currentAiSettingsRows ?? []);
  const promise = Promise.resolve(rows);
  return {
    limit: vi.fn(() => promise),
    then: promise.then.bind(promise),
    catch: promise.catch.bind(promise),
    finally: promise.finally.bind(promise),
  };
});

let currentAiSettingsRows: unknown[] = [];
let currentAttachmentRows: unknown[] = [];

function mockDb(options: {
  deleted?: unknown[];
  aiSettingsRows?: unknown[];
  attachmentRows?: unknown[];
}): { updateSet: ReturnType<typeof vi.fn> } {
  const updateSet = vi.fn().mockReturnThis();
  currentAiSettingsRows = options.aiSettingsRows ?? [];
  currentAttachmentRows = options.attachmentRows ?? [];
  currentTable = null;
  mockedGetDb.mockReturnValue({
    delete: vi.fn().mockReturnValue({
      where: vi.fn().mockReturnThis(),
      returning: vi.fn().mockResolvedValue(options.deleted ?? []),
    }),
    select: vi.fn().mockReturnThis(),
    from: vi.fn((table: unknown) => {
      currentTable = table;
      return { where: whereMock };
    }),
    where: whereMock,
    update: vi.fn().mockReturnValue({
      set: updateSet,
      where: vi.fn().mockResolvedValue([]),
    }),
  } as unknown as ReturnType<typeof getDb>);
  return { updateSet };
}

describe("deleteRecipientProfile", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
    mockedRemoveAttachmentObject.mockResolvedValue(undefined);
  });

  it("removes the stored attachment objects of the deleted profile", async () => {
    mockDb({
      deleted: [PROFILE],
      attachmentRows: [{ id: "att_001", storageKey: "orgs/org_001/attachments/att_001" }],
    });

    await deleteRecipientProfile({ id: "rp_001", organizationId: "org_001" });

    expect(mockedRemoveAttachmentObject).toHaveBeenCalledWith("orgs/org_001/attachments/att_001");
  });

  it("deletes the profile, prunes the AI allowlist, and writes an audit record", async () => {
    const { updateSet } = mockDb({
      deleted: [PROFILE],
      aiSettingsRows: [{ allowedProfileIds: JSON.stringify(["rp_001", "rp_002"]), mode: "allow" }],
    });

    const result = await deleteRecipientProfile({ id: "rp_001", organizationId: "org_001" });

    expect(result).toEqual({ id: "rp_001" });
    expect(updateSet).toHaveBeenCalledWith(
      expect.objectContaining({
        allowedProfileIds: JSON.stringify(["rp_002"]),
        updatedAt: expect.any(String),
      }),
    );
    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "recipient_profile.deleted", targetId: "rp_001" }),
    );
  });

  it("skips the allowlist write when the profile is not in the allowed list", async () => {
    const { updateSet } = mockDb({
      deleted: [PROFILE],
      aiSettingsRows: [{ allowedProfileIds: JSON.stringify(["rp_other"]), mode: "ask" }],
    });

    await deleteRecipientProfile({ id: "rp_001", organizationId: "org_001" });

    expect(updateSet).not.toHaveBeenCalled();
  });

  it("returns NOT_FOUND when the profile does not exist in the organization", async () => {
    mockDb({ deleted: [] });

    try {
      await deleteRecipientProfile({ id: "rp_missing", organizationId: "org_001" });
      expect.unreachable("expected NOT_FOUND");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("NOT_FOUND");
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue({
      role: "member",
      userId: "u2",
    } as unknown as Membership);
    mockDb({ deleted: [PROFILE] });

    try {
      await deleteRecipientProfile({ id: "rp_001", organizationId: "org_001" });
      expect.unreachable("expected FORBIDDEN");
    } catch (error) {
      expect((error as { statusCode?: number }).statusCode).toBe(403);
    }
  });
});

describe("parseAllowedProfileIds", () => {
  it("round-trips through the delete helper and tolerates malformed JSON", () => {
    expect(parseAllowedProfileIds(JSON.stringify(["a", "b"]))).toEqual(["a", "b"]);
    expect(parseAllowedProfileIds("[]")).toEqual([]);
    expect(parseAllowedProfileIds(null)).toEqual([]);
    expect(parseAllowedProfileIds("{")).toEqual([]);
    expect(parseAllowedProfileIds(JSON.stringify(["a", 3]))).toEqual(["a"]);
  });
});

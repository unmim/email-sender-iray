import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/attachments/storage", () => ({
  removeAttachmentObject: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { removeAttachmentObject } from "@/lib/attachments/storage";
import { AttachmentStorageError } from "@/lib/attachments/errors";
import { deleteProfileAttachment } from "@/actions/profile-attachments/delete";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedRemove = vi.mocked(removeAttachmentObject);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ADMIN = { role: "owner", userId: "user_1" } as unknown as Membership;
const MEMBER = { role: "member", userId: "user_2" } as unknown as Membership;

const ATTACHMENT_ROW = {
  id: "att_001",
  organizationId: "org_001",
  profileId: "rp_001",
  fileName: "logo.png",
  mimeType: "image/png",
  byteSize: 24,
  width: 1200,
  height: 800,
  storageKey: "orgs/org_001/attachments/att_001",
  allowedProviders: '["openai"]',
  createdAt: "2026-11-14T00:00:00.000Z",
  updatedAt: "2026-11-14T00:00:00.000Z",
};

function mockDb(options: { found?: unknown[]; deleted?: unknown[] }): void {
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue(options.found ?? []),
    delete: vi.fn().mockReturnThis(),
    returning: vi.fn().mockResolvedValue(options.deleted ?? []),
  } as unknown as ReturnType<typeof getDb>);
}

describe("deleteProfileAttachment", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
    mockedRemove.mockResolvedValue(undefined);
  });

  it("removes the stored object before deleting the metadata row", async () => {
    mockDb({ found: [ATTACHMENT_ROW], deleted: [ATTACHMENT_ROW] });

    const result = await deleteProfileAttachment({
      organizationId: "org_001",
      id: "att_001",
    });

    expect(mockedRemove).toHaveBeenCalledWith("orgs/org_001/attachments/att_001");
    expect(result).toEqual({ id: "att_001" });
  });

  it("audits the removal", async () => {
    mockDb({ found: [ATTACHMENT_ROW], deleted: [ATTACHMENT_ROW] });

    await deleteProfileAttachment({ organizationId: "org_001", id: "att_001" });

    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "recipient_profile.attachment_deleted",
        targetId: "rp_001",
      }),
    );
  });

  it("returns a 404 when the attachment does not exist", async () => {
    mockDb({ found: [], deleted: [] });

    try {
      await deleteProfileAttachment({ organizationId: "org_001", id: "att_missing" });
      expect.unreachable("expected NOT_FOUND");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("NOT_FOUND");
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
    expect(mockedRemove).not.toHaveBeenCalled();
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue(MEMBER);
    mockDb({ found: [ATTACHMENT_ROW], deleted: [ATTACHMENT_ROW] });

    try {
      await deleteProfileAttachment({ organizationId: "org_001", id: "att_001" });
      expect.unreachable("expected FORBIDDEN");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("FORBIDDEN");
      expect((error as { statusCode?: number }).statusCode).toBe(403);
    }
    expect(mockedRemove).not.toHaveBeenCalled();
  });

  it("keeps the metadata row when the object cannot be removed", async () => {
    mockedRemove.mockRejectedValue(new Error("R2 delete failed"));
    mockDb({ found: [ATTACHMENT_ROW], deleted: [ATTACHMENT_ROW] });

    await expect(
      deleteProfileAttachment({ organizationId: "org_001", id: "att_001" }),
    ).rejects.toThrow("R2 delete failed");
  });

  it("returns 503 when the deployment has no object store", async () => {
    mockedRemove.mockRejectedValue(
      new AttachmentStorageError("BINDING_MISSING", "Attachment storage is not configured"),
    );
    mockDb({ found: [ATTACHMENT_ROW], deleted: [ATTACHMENT_ROW] });

    await expect(
      deleteProfileAttachment({ organizationId: "org_001", id: "att_001" }),
    ).rejects.toMatchObject({
      code: "STORAGE_UNAVAILABLE",
      statusCode: 503,
    });
  });

  it("returns 404 when the stored object is already gone", async () => {
    mockedRemove.mockRejectedValue(
      new AttachmentStorageError("OBJECT_MISSING", "The attachment file is no longer available"),
    );
    mockDb({ found: [ATTACHMENT_ROW], deleted: [ATTACHMENT_ROW] });

    await expect(
      deleteProfileAttachment({ organizationId: "org_001", id: "att_001" }),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      statusCode: 404,
    });
  });

  it("requires an attachment id", async () => {
    try {
      await deleteProfileAttachment({ organizationId: "org_001", id: "" });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });
});

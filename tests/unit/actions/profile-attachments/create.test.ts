import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/attachments/storage", () => ({
  storeAttachmentBytes: vi.fn(),
  removeAttachmentObject: vi.fn(),
  loadAttachmentBytes: vi.fn(),
  buildAttachmentObjectKey: vi.fn(
    (organizationId: string, attachmentId: string) =>
      `orgs/${organizationId}/attachments/${attachmentId}`,
  ),
}));
vi.mock("@/lib/attachments/availability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/attachments/availability")>()),
  isAttachmentStorageAvailable: vi.fn(() => true),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { storeAttachmentBytes, removeAttachmentObject } from "@/lib/attachments/storage";
import { isAttachmentStorageAvailable } from "@/lib/attachments/availability";
import { AttachmentStorageError } from "@/lib/attachments/errors";
import { createProfileAttachment } from "@/actions/profile-attachments/create";
import { pngBytes } from "../../../helpers/images";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);
const mockedStore = vi.mocked(storeAttachmentBytes);
const mockedRemove = vi.mocked(removeAttachmentObject);
const mockedIsStorageAvailable = vi.mocked(isAttachmentStorageAvailable);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

const ADMIN = { role: "owner", userId: "user_1" } as unknown as Membership;
const MEMBER = { role: "member", userId: "user_2" } as unknown as Membership;

const PROFILE_ROW = { id: "rp_001" };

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

function formData(overrides: Record<string, string | File> = {}): FormData {
  const data = new FormData();
  data.set("organizationId", "org_001");
  data.set("profileId", "rp_001");
  data.set("allowedProviders", '["openai"]');
  data.set("file", new File([pngBytes(1200, 800)], "logo.png", { type: "image/png" }));
  for (const [key, value] of Object.entries(overrides)) {
    data.set(key, value);
  }
  return data;
}

function mockDb(options: { profile?: unknown[]; existing?: unknown[]; inserted?: unknown[] }): {
  values: ReturnType<typeof vi.fn>;
} {
  const values = vi.fn().mockReturnThis();
  let selectCall = 0;
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn(() => {
      const rows = [options.profile ?? [], options.existing ?? []][selectCall] ?? [];
      selectCall += 1;
      return Promise.resolve(rows);
    }),
    insert: vi.fn().mockReturnThis(),
    values,
    returning: vi.fn().mockResolvedValue(options.inserted ?? []),
  } as unknown as ReturnType<typeof getDb>);
  return { values };
}

describe("createProfileAttachment", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
    mockedStore.mockResolvedValue(undefined);
    mockedRemove.mockResolvedValue(undefined);
    mockedIsStorageAvailable.mockReturnValue(true);
  });

  it("stores the detected image type and the consent list", async () => {
    const { values } = mockDb({ profile: [PROFILE_ROW], inserted: [ATTACHMENT_ROW] });

    const result = await createProfileAttachment(formData());

    expect(result).toMatchObject({
      id: "att_001",
      fileName: "logo.png",
      mimeType: "image/png",
      width: 1200,
      height: 800,
      allowedProviders: ["openai"],
    });
    const payload = values.mock.calls[0]?.[0] as {
      mimeType: string;
      width: number;
      allowedProviders: string;
      storageKey: string;
    };
    expect(payload.mimeType).toBe("image/png");
    expect(payload.width).toBe(1200);
    expect(payload.allowedProviders).toBe('["openai"]');
    expect(payload.storageKey).toMatch(
      /^orgs\/org_001\/attachments\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
    expect(mockedStore).toHaveBeenCalledTimes(1);
  });

  it("ignores the client-declared type and uses the detected one", async () => {
    const { values } = mockDb({ profile: [PROFILE_ROW], inserted: [ATTACHMENT_ROW] });

    await createProfileAttachment(
      formData({ file: new File([pngBytes(10, 10)], "logo.png", { type: "text/plain" }) }),
    );

    const payload = values.mock.calls[0]?.[0] as { mimeType: string };
    expect(payload.mimeType).toBe("image/png");
  });

  it("audits the upload without storing the file bytes", async () => {
    mockDb({ profile: [PROFILE_ROW], inserted: [ATTACHMENT_ROW] });

    await createProfileAttachment(formData());

    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "recipient_profile.attachment_created",
        targetType: "recipient_profile",
      }),
    );
    const audit = mockedRecordAudit.mock.calls[0]?.[0] as {
      metadata: Record<string, unknown>;
    };
    expect(audit.metadata).toMatchObject({ mimeType: "image/png", allowedProviders: ["openai"] });
    expect(JSON.stringify(audit.metadata)).not.toMatch(/base64/i);
  });

  it("rejects a file that is not a supported image before storing anything", async () => {
    mockDb({ profile: [PROFILE_ROW], inserted: [ATTACHMENT_ROW] });

    try {
      await createProfileAttachment(
        formData({
          file: new File([new Uint8Array([1, 2, 3, 4])], "notes.txt", { type: "text/plain" }),
        }),
      );
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
    expect(mockedStore).not.toHaveBeenCalled();
  });

  it("rejects a file without any authorized provider", async () => {
    mockDb({ profile: [PROFILE_ROW], inserted: [ATTACHMENT_ROW] });

    try {
      await createProfileAttachment(formData({ allowedProviders: "[]" }));
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
    expect(mockedStore).not.toHaveBeenCalled();
  });

  it("rejects an unknown provider id", async () => {
    mockDb({ profile: [PROFILE_ROW], inserted: [ATTACHMENT_ROW] });

    try {
      await createProfileAttachment(formData({ allowedProviders: '["not-a-provider"]' }));
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue(MEMBER);
    mockDb({ profile: [PROFILE_ROW], inserted: [ATTACHMENT_ROW] });

    try {
      await createProfileAttachment(formData());
      expect.unreachable("expected FORBIDDEN");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("FORBIDDEN");
      expect((error as { statusCode?: number }).statusCode).toBe(403);
    }
    expect(mockedStore).not.toHaveBeenCalled();
  });

  it("returns a 404 when the profile does not belong to the organization", async () => {
    mockDb({ profile: [], inserted: [ATTACHMENT_ROW] });

    try {
      await createProfileAttachment(formData());
      expect.unreachable("expected NOT_FOUND");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("NOT_FOUND");
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
    expect(mockedStore).not.toHaveBeenCalled();
  });

  it("rejects the upload once the profile holds the maximum number of images", async () => {
    mockDb({
      profile: [PROFILE_ROW],
      existing: Array.from({ length: 10 }, (_value, index) => ({ id: `att_${index}` })),
      inserted: [ATTACHMENT_ROW],
    });

    try {
      await createProfileAttachment(formData());
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
    expect(mockedStore).not.toHaveBeenCalled();
  });

  it("removes the stored object when the metadata row cannot be written", async () => {
    mockedGetDb.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      from: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValueOnce([PROFILE_ROW]).mockResolvedValueOnce([]),
      insert: vi.fn().mockReturnThis(),
      values: vi.fn().mockReturnThis(),
      returning: vi.fn().mockRejectedValue(new Error("D1 write failed")),
    } as unknown as ReturnType<typeof getDb>);

    await expect(createProfileAttachment(formData())).rejects.toThrow("D1 write failed");
    expect(mockedRemove).toHaveBeenCalledTimes(1);
  });

  it("returns 503 without storing anything when the deployment has no object store", async () => {
    mockedIsStorageAvailable.mockReturnValue(false);
    mockDb({ profile: [PROFILE_ROW], inserted: [ATTACHMENT_ROW] });

    try {
      await createProfileAttachment(formData());
      expect.unreachable("expected STORAGE_UNAVAILABLE");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("STORAGE_UNAVAILABLE");
      expect((error as { statusCode?: number }).statusCode).toBe(503);
    }
    expect(mockedStore).not.toHaveBeenCalled();
  });

  it("returns 503 when the object store disappears between the check and the write", async () => {
    mockedStore.mockRejectedValue(
      new AttachmentStorageError("BINDING_MISSING", "Attachment storage is not configured"),
    );
    mockDb({ profile: [PROFILE_ROW], inserted: [ATTACHMENT_ROW] });

    await expect(createProfileAttachment(formData())).rejects.toMatchObject({
      code: "STORAGE_UNAVAILABLE",
      statusCode: 503,
    });
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/actions/_lib/audit", () => ({ recordAudit: vi.fn() }));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { recordAudit } from "@/actions/_lib/audit";
import { updateProfileAttachmentProviders } from "@/actions/profile-attachments/update";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);
const mockedRecordAudit = vi.mocked(recordAudit);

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

function mockDb(updated: unknown[]): { set: ReturnType<typeof vi.fn> } {
  const set = vi.fn().mockReturnThis();
  mockedGetDb.mockReturnValue({
    update: vi.fn().mockReturnThis(),
    set,
    where: vi.fn().mockReturnThis(),
    returning: vi.fn().mockResolvedValue(updated),
  } as unknown as ReturnType<typeof getDb>);
  return { set };
}

describe("updateProfileAttachmentProviders", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(ADMIN);
    mockedRecordAudit.mockResolvedValue(undefined);
  });

  it("persists the new consent list and returns it", async () => {
    const { set } = mockDb([{ ...ATTACHMENT_ROW, allowedProviders: '["anthropic"]' }]);

    const result = await updateProfileAttachmentProviders({
      organizationId: "org_001",
      id: "att_001",
      allowedProviders: ["anthropic"],
    });

    const payload = set.mock.calls[0]?.[0] as { allowedProviders: string };
    expect(payload.allowedProviders).toBe('["anthropic"]');
    expect(result.allowedProviders).toEqual(["anthropic"]);
  });

  it("audits the consent change", async () => {
    mockDb([{ ...ATTACHMENT_ROW, allowedProviders: '["anthropic"]' }]);

    await updateProfileAttachmentProviders({
      organizationId: "org_001",
      id: "att_001",
      allowedProviders: ["anthropic"],
    });

    expect(mockedRecordAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "recipient_profile.attachment_consent_updated",
        metadata: { attachmentId: "att_001", allowedProviders: ["anthropic"] },
      }),
    );
  });

  it("rejects an empty consent list", async () => {
    mockDb([ATTACHMENT_ROW]);

    try {
      await updateProfileAttachmentProviders({
        organizationId: "org_001",
        id: "att_001",
        allowedProviders: [],
      });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects an unknown provider id", async () => {
    mockDb([ATTACHMENT_ROW]);

    try {
      await updateProfileAttachmentProviders({
        organizationId: "org_001",
        id: "att_001",
        allowedProviders: ["not-a-provider"],
      });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects non-admin members", async () => {
    mockedVerifyMembership.mockResolvedValue(MEMBER);
    mockDb([ATTACHMENT_ROW]);

    try {
      await updateProfileAttachmentProviders({
        organizationId: "org_001",
        id: "att_001",
        allowedProviders: ["openai"],
      });
      expect.unreachable("expected FORBIDDEN");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("FORBIDDEN");
      expect((error as { statusCode?: number }).statusCode).toBe(403);
    }
  });

  it("returns a 404 when the attachment does not exist", async () => {
    mockDb([]);

    try {
      await updateProfileAttachmentProviders({
        organizationId: "org_001",
        id: "att_missing",
        allowedProviders: ["openai"],
      });
      expect.unreachable("expected NOT_FOUND");
    } catch (error) {
      expect((error as { code?: string; statusCode?: number }).code).toBe("NOT_FOUND");
      expect((error as { statusCode?: number }).statusCode).toBe(404);
    }
  });
});

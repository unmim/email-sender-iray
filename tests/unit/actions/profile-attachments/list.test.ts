import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/db/db", () => ({ getDb: vi.fn() }));
vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));

import { getDb } from "@/lib/db/db";
import { verifyOrganizationMembership } from "@/lib/services/auth";
import { listProfileAttachments } from "@/actions/profile-attachments/list";

const mockedGetDb = vi.mocked(getDb);
const mockedVerifyMembership = vi.mocked(verifyOrganizationMembership);

type Membership = Awaited<ReturnType<typeof verifyOrganizationMembership>>;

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

function mockDb(rows: unknown[]): void {
  mockedGetDb.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockResolvedValue(rows),
  } as unknown as ReturnType<typeof getDb>);
}

describe("listProfileAttachments", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedVerifyMembership.mockResolvedValue(MEMBER);
  });

  it("returns the attachments of the profile with their consent list", async () => {
    mockDb([ATTACHMENT_ROW]);

    const result = await listProfileAttachments({
      organizationId: "org_001",
      profileId: "rp_001",
    });

    expect(result).toEqual([
      {
        id: "att_001",
        organizationId: "org_001",
        profileId: "rp_001",
        fileName: "logo.png",
        mimeType: "image/png",
        byteSize: 24,
        width: 1200,
        height: 800,
        allowedProviders: ["openai"],
        createdAt: "2026-11-14T00:00:00.000Z",
        updatedAt: "2026-11-14T00:00:00.000Z",
      },
    ]);
  });

  it("never exposes the storage key to the client", async () => {
    mockDb([ATTACHMENT_ROW]);

    const [attachment] = await listProfileAttachments({
      organizationId: "org_001",
      profileId: "rp_001",
    });

    expect(attachment).not.toHaveProperty("storageKey");
  });

  it("returns an empty list when the profile has no images", async () => {
    mockDb([]);

    await expect(
      listProfileAttachments({ organizationId: "org_001", profileId: "rp_001" }),
    ).resolves.toEqual([]);
  });

  it("requires an organization id", async () => {
    try {
      await listProfileAttachments({ organizationId: "", profileId: "rp_001" });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });

  it("requires a profile id", async () => {
    try {
      await listProfileAttachments({ organizationId: "org_001", profileId: "" });
      expect.unreachable("expected VALIDATION_ERROR");
    } catch (error) {
      expect((error as { code?: string }).code).toBe("VALIDATION_ERROR");
    }
  });

  it("rejects a caller that is not a member of the organization", async () => {
    mockedVerifyMembership.mockRejectedValue(new Error("not a member"));

    await expect(
      listProfileAttachments({ organizationId: "org_001", profileId: "rp_001" }),
    ).rejects.toThrow("not a member");
  });
});

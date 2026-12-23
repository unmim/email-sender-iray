import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/services/auth", () => ({
  getAuthenticatedSession: vi.fn(),
  verifyOrganizationMembership: vi.fn(),
  requireAdmin: vi.fn(),
}));
vi.mock("@/lib/attachments/availability", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/attachments/availability")>()),
  isAttachmentStorageAvailable: vi.fn(() => true),
}));

import { getAuthenticatedSession } from "@/lib/services/auth";
import { isAttachmentStorageAvailable } from "@/lib/attachments/availability";
import { getAttachmentStorageAvailability } from "@/actions/profile-attachments/availability";

const mockedGetSession = vi.mocked(getAuthenticatedSession);
const mockedIsStorageAvailable = vi.mocked(isAttachmentStorageAvailable);

describe("getAttachmentStorageAvailability", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedGetSession.mockResolvedValue({
      user: { id: "user_1" },
      session: { id: "session_1" },
    } as unknown as Awaited<ReturnType<typeof getAuthenticatedSession>>);
    mockedIsStorageAvailable.mockReturnValue(true);
  });

  it("reports the store as available", async () => {
    const result = await getAttachmentStorageAvailability();

    expect(result.available).toBe(true);
    expect(result.message).toContain("available");
  });

  it("reports the store as unavailable with an explanation", async () => {
    mockedIsStorageAvailable.mockReturnValue(false);

    const result = await getAttachmentStorageAvailability();

    expect(result.available).toBe(false);
    expect(result.message).toContain("not available");
  });

  it("requires an authenticated session", async () => {
    mockedGetSession.mockRejectedValue(new Error("Not authenticated"));

    await expect(getAttachmentStorageAvailability()).rejects.toThrow("Not authenticated");
    expect(mockedIsStorageAvailable).not.toHaveBeenCalled();
  });
});

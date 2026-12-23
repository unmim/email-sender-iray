import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("@/actions", () => ({
  createProfileAttachment: vi.fn(),
  deleteProfileAttachment: vi.fn(),
  getAttachmentStorageAvailability: vi.fn(),
  listProfileAttachments: vi.fn(),
  updateProfileAttachmentProviders: vi.fn(),
}));

import { ToastProvider } from "@/components/ui";
import { getAttachmentStorageAvailability, listProfileAttachments } from "@/actions";
import { ProfileAttachmentsModal } from "@/app/dashboard/recipient-profiles/ProfileAttachmentsModal";

const mockedAvailability = vi.mocked(getAttachmentStorageAvailability);
const mockedList = vi.mocked(listProfileAttachments);

const UNAVAILABLE_MESSAGE =
  "Image attachments are not available on this deployment — the object store is not configured.";

function renderModal(): void {
  render(
    <ToastProvider>
      <ProfileAttachmentsModal
        open
        onClose={() => undefined}
        organizationId="org_001"
        profileId="rp_001"
        profileName="Acme Ops"
        isAdmin
      />
    </ToastProvider>,
  );
}

describe("ProfileAttachmentsModal", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockedList.mockResolvedValue([]);
    mockedAvailability.mockResolvedValue({
      available: true,
      message: "Image attachments are available.",
    });
  });

  it("offers the upload control when the deployment has an object store", async () => {
    renderModal();

    expect(await screen.findByRole("button", { name: /Upload image/ })).toBeInTheDocument();
    expect(screen.queryByText(UNAVAILABLE_MESSAGE)).not.toBeInTheDocument();
  });

  it("states plainly that image attachments are unavailable and hides the upload control", async () => {
    mockedAvailability.mockResolvedValue({
      available: false,
      message: UNAVAILABLE_MESSAGE,
    });

    renderModal();

    expect(await screen.findByText(UNAVAILABLE_MESSAGE)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Upload image/ })).not.toBeInTheDocument(),
    );
  });

  it("still lists the images that are already attached", async () => {
    mockedAvailability.mockResolvedValue({
      available: false,
      message: UNAVAILABLE_MESSAGE,
    });
    mockedList.mockResolvedValue([
      {
        id: "att_001",
        organizationId: "org_001",
        profileId: "rp_001",
        fileName: "logo.png",
        mimeType: "image/png",
        byteSize: 24,
        width: 1200,
        height: 800,
        storageKey: "orgs/org_001/attachments/att_001",
        allowedProviders: ["openai"],
        createdAt: "2026-11-14T00:00:00.000Z",
        updatedAt: "2026-11-14T00:00:00.000Z",
      },
    ] as unknown as Awaited<ReturnType<typeof listProfileAttachments>>);

    renderModal();

    expect(await screen.findByText("logo.png")).toBeInTheDocument();
  });
});

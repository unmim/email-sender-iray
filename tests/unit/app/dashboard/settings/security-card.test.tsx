import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("@/lib/auth-client", () => ({
  authClient: {
    listAccounts: vi.fn(),
    linkSocial: vi.fn(),
    unlinkAccount: vi.fn(),
    changePassword: vi.fn(),
  },
}));

import { SecurityCard } from "@/app/dashboard/settings/SecurityCard";
import { authClient } from "@/lib/auth-client";

const mockedListAccounts = vi.mocked(authClient.listAccounts);
const mockedLinkSocial = vi.mocked(authClient.linkSocial);
const mockedUnlinkAccount = vi.mocked(authClient.unlinkAccount);
const mockedChangePassword = vi.mocked(authClient.changePassword);

const PASSWORD_ACCOUNT = { id: "acc_password", providerId: "credential" };
const GOOGLE_ACCOUNT = { id: "acc_google", providerId: "google" };

function listAccountsResponse(accounts: Array<{ id: string; providerId: string }>): never {
  return { data: accounts, error: null } as never;
}

async function renderCard(): Promise<void> {
  render(<SecurityCard />);
  await waitFor(() => expect(screen.queryAllByText("Connected").length).toBeGreaterThan(0));
}

function fillPasswordForm(current: string, next: string, confirm: string): void {
  fireEvent.change(screen.getByLabelText("Current password"), { target: { value: current } });
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: next } });
  fireEvent.change(screen.getByLabelText("Confirm new password"), { target: { value: confirm } });
  const form = screen
    .getByRole("button", { name: "Change password" })
    .closest("form") as HTMLFormElement;
  fireEvent.submit(form);
}

describe("SecurityCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedListAccounts.mockResolvedValue(listAccountsResponse([PASSWORD_ACCOUNT]));
  });

  it("lists the linked sign-in methods", async () => {
    mockedListAccounts.mockResolvedValue(listAccountsResponse([PASSWORD_ACCOUNT, GOOGLE_ACCOUNT]));
    await renderCard();

    expect(screen.getByText("Email and password")).toBeInTheDocument();
    expect(screen.getByText("Google")).toBeInTheDocument();
    expect(screen.getAllByText("Connected")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Connect Google" })).not.toBeInTheDocument();
  });

  it("reports a failure to load linked accounts", async () => {
    mockedListAccounts.mockResolvedValue({
      data: null,
      error: { message: "Session expired" },
    } as never);

    render(<SecurityCard />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Session expired");
  });

  it("connects Google with the settings callback", async () => {
    mockedLinkSocial.mockResolvedValue({ data: null, error: null } as never);
    await renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Connect Google" }));

    await waitFor(() =>
      expect(mockedLinkSocial).toHaveBeenCalledWith({
        provider: "google",
        callbackURL: "http://localhost:3000/dashboard/settings",
        errorCallbackURL: "/oauth-error?flow=link",
      }),
    );
  });

  it("surfaces a Google linking failure inline", async () => {
    mockedLinkSocial.mockResolvedValue({
      data: null,
      error: { message: "Google is not configured" },
    } as never);
    await renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Connect Google" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Google is not configured");
  });

  it("keeps the only sign-in method from being disconnected", async () => {
    mockedListAccounts.mockResolvedValue(listAccountsResponse([GOOGLE_ACCOUNT]));
    await renderCard();

    expect(screen.getByRole("button", { name: "Disconnect" })).toBeDisabled();
  });

  it("disconnects Google after confirmation and reloads the list", async () => {
    mockedListAccounts
      .mockResolvedValueOnce(listAccountsResponse([PASSWORD_ACCOUNT, GOOGLE_ACCOUNT]))
      .mockResolvedValue(listAccountsResponse([PASSWORD_ACCOUNT]));
    mockedUnlinkAccount.mockResolvedValue({ data: null, error: null } as never);
    await renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));

    await waitFor(() =>
      expect(mockedUnlinkAccount).toHaveBeenCalledWith({ accountId: "acc_google" }),
    );
    expect(await screen.findByText("Google has been disconnected.")).toBeInTheDocument();
    await waitFor(() => expect(mockedListAccounts).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("Google")).not.toBeInTheDocument();
  });

  it("reports an unlink failure without changing the list", async () => {
    mockedListAccounts.mockResolvedValue(listAccountsResponse([PASSWORD_ACCOUNT, GOOGLE_ACCOUNT]));
    mockedUnlinkAccount.mockResolvedValue({
      data: null,
      error: { message: "Failed to unlink last account" },
    } as never);
    await renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Disconnect" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Failed to unlink last account");
    expect(screen.getByText("Google")).toBeInTheDocument();
  });

  it("rejects mismatched new passwords before calling the API", async () => {
    await renderCard();

    fillPasswordForm("current-pass", "new-password", "different-pass");

    expect(await screen.findByRole("alert")).toHaveTextContent("New passwords do not match");
    expect(mockedChangePassword).not.toHaveBeenCalled();
  });

  it("rejects new passwords shorter than eight characters", async () => {
    await renderCard();

    fillPasswordForm("current-pass", "short1", "short1");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must be at least 8 characters",
    );
    expect(mockedChangePassword).not.toHaveBeenCalled();
  });

  it("changes the password and revokes other sessions", async () => {
    mockedChangePassword.mockResolvedValue({ data: null, error: null } as never);
    await renderCard();

    fillPasswordForm("current-pass", "new-password", "new-password");

    expect(
      await screen.findByText("Password updated. Other sessions were signed out."),
    ).toBeInTheDocument();
    expect(mockedChangePassword).toHaveBeenCalledWith({
      currentPassword: "current-pass",
      newPassword: "new-password",
      revokeOtherSessions: true,
    });
    expect(screen.getByLabelText("Current password")).toHaveValue("");
  });

  it("reports a rejected password change", async () => {
    mockedChangePassword.mockResolvedValue({
      data: null,
      error: { message: "Invalid password" },
    } as never);
    await renderCard();

    fillPasswordForm("wrong-pass", "new-password", "new-password");

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid password");
    expect(screen.getByLabelText("Current password")).toHaveValue("wrong-pass");
  });

  it("explains the missing password form for Google-only accounts", async () => {
    mockedListAccounts.mockResolvedValue(listAccountsResponse([GOOGLE_ACCOUNT]));
    await renderCard();

    expect(screen.queryByLabelText("Current password")).not.toBeInTheDocument();
    expect(
      screen.getByText(/This account signs in with Google and has no password/),
    ).toBeInTheDocument();
  });
});

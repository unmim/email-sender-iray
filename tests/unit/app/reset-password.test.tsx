import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/lib/auth-client", () => ({
  authClient: { resetPassword: vi.fn() },
}));

import ResetPasswordPage from "@/app/(auth)/reset-password/page";
import { authClient } from "@/lib/auth-client";

const mockedResetPassword = vi.mocked(authClient.resetPassword);

async function renderPage(searchParams: Record<string, string | string[]>): Promise<void> {
  const ui = await ResetPasswordPage({ searchParams: Promise.resolve(searchParams) });
  render(ui);
}

function submit(password: string, confirmPassword: string): void {
  fireEvent.change(screen.getByPlaceholderText("Min. 8 characters"), {
    target: { value: password },
  });
  fireEvent.change(screen.getByPlaceholderText("Repeat your new password"), {
    target: { value: confirmPassword },
  });
  const form = document.querySelector("form");
  expect(form).not.toBeNull();
  if (form) fireEvent.submit(form);
}

describe("ResetPasswordPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedResetPassword.mockResolvedValue({ error: null, data: null } as never);
  });

  it("reports a missing reset token", async () => {
    await renderPage({});

    expect(screen.getByRole("alert")).toHaveTextContent("This link is missing its reset token.");
    expect(screen.getByRole("link", { name: "Request a new link" })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
    expect(screen.queryByPlaceholderText("Min. 8 characters")).not.toBeInTheDocument();
  });

  it("treats a repeated token parameter as missing", async () => {
    await renderPage({ token: ["one", "two"] });

    expect(screen.getByRole("alert")).toHaveTextContent("This link is missing its reset token.");
  });

  it("rejects mismatched passwords before calling the API", async () => {
    await renderPage({ token: "reset-token" });

    submit("supersecret", "different-pass");

    expect(await screen.findByRole("alert")).toHaveTextContent("Passwords do not match");
    expect(mockedResetPassword).not.toHaveBeenCalled();
  });

  it("rejects passwords shorter than eight characters", async () => {
    await renderPage({ token: "reset-token" });

    submit("short1", "short1");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must be at least 8 characters",
    );
    expect(mockedResetPassword).not.toHaveBeenCalled();
  });

  it("resets the password with the token from the link", async () => {
    await renderPage({ token: "reset-token" });

    submit("supersecret", "supersecret");

    expect(
      await screen.findByText(/Your password has been changed and other sessions were signed out/),
    ).toBeInTheDocument();
    expect(mockedResetPassword).toHaveBeenCalledWith({
      newPassword: "supersecret",
      token: "reset-token",
    });
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("surfaces an expired or invalid token error", async () => {
    mockedResetPassword.mockResolvedValue({
      error: { message: "Invalid token" },
    } as never);
    await renderPage({ token: "expired-token" });

    submit("supersecret", "supersecret");

    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid token");
  });

  it("uses a default message when the API returns no message", async () => {
    mockedResetPassword.mockResolvedValue({ error: { message: "" } } as never);
    await renderPage({ token: "stale-token" });

    submit("supersecret", "supersecret");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This reset link is invalid or has expired",
    );
  });

  it("handles thrown network errors", async () => {
    mockedResetPassword.mockRejectedValue(new Error("Network down"));
    await renderPage({ token: "reset-token" });

    submit("supersecret", "supersecret");

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Network down"));
  });
});

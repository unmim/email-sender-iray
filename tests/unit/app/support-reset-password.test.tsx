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

vi.mock("@/actions/admin-password-resets", () => ({
  completeAdminPasswordReset: vi.fn(),
}));

import SupportResetPasswordPage from "@/app/(auth)/reset-password/support/page";
import { completeAdminPasswordReset } from "@/actions/admin-password-resets";

const mockedComplete = vi.mocked(completeAdminPasswordReset);

async function renderPage(searchParams: Record<string, string | string[]>): Promise<void> {
  const ui = await SupportResetPasswordPage({ searchParams: Promise.resolve(searchParams) });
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

describe("SupportResetPasswordPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedComplete.mockResolvedValue({ email: "member@esiray.test" });
  });

  it("reports a missing recovery code and points at support", async () => {
    await renderPage({});

    expect(screen.getByRole("alert")).toHaveTextContent("This link is missing its recovery code.");
    expect(screen.getByRole("link", { name: "mikaiahranaivoson@gmail.com" })).toHaveAttribute(
      "href",
      "mailto:mikaiahranaivoson@gmail.com",
    );
    expect(screen.queryByPlaceholderText("Min. 8 characters")).not.toBeInTheDocument();
  });

  it("treats a repeated token parameter as missing", async () => {
    await renderPage({ token: ["one", "two"] });

    expect(screen.getByRole("alert")).toHaveTextContent("This link is missing its recovery code.");
  });

  it("rejects mismatched passwords before calling the action", async () => {
    await renderPage({ token: "d".repeat(64) });

    submit("supersecret", "different-pass");

    expect(await screen.findByRole("alert")).toHaveTextContent("Passwords do not match");
    expect(mockedComplete).not.toHaveBeenCalled();
  });

  it("rejects passwords shorter than eight characters", async () => {
    await renderPage({ token: "d".repeat(64) });

    submit("short1", "short1");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must be at least 8 characters",
    );
    expect(mockedComplete).not.toHaveBeenCalled();
  });

  it("sets the new password with the token from the link", async () => {
    const token = "d".repeat(64);
    await renderPage({ token });

    submit("supersecret", "supersecret");

    expect(await screen.findByText(/every other session was signed out/)).toBeInTheDocument();
    expect(mockedComplete).toHaveBeenCalledWith({ token, newPassword: "supersecret" });
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("surfaces an expired or reused link error", async () => {
    mockedComplete.mockRejectedValue(new Error("This recovery link is invalid or has expired."));
    await renderPage({ token: "d".repeat(64) });

    submit("supersecret", "supersecret");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This recovery link is invalid or has expired.",
    );
  });

  it("uses a default message for non-Error rejections", async () => {
    mockedComplete.mockRejectedValue("weird");
    await renderPage({ token: "d".repeat(64) });

    submit("supersecret", "supersecret");

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "This recovery link is invalid or has expired. Contact support for a new one.",
      ),
    );
  });
});

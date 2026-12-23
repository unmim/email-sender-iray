import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { env } from "cloudflare:workers";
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
  authClient: { requestPasswordReset: vi.fn() },
}));

import ForgotPasswordPage from "@/app/(auth)/forgot-password/page";
import { authClient } from "@/lib/auth-client";

const mockedRequestReset = vi.mocked(authClient.requestPasswordReset);
const testEnv = env as unknown as Record<string, unknown>;

function enableDelivery(): void {
  testEnv.EMAIL = { send: vi.fn(async () => ({ messageId: "msg_1" })) };
  testEnv.EMAIL_FROM = "security@mail.esiray.app";
}

function submit(email: string): void {
  fireEvent.change(screen.getByPlaceholderText("you@example.com"), { target: { value: email } });
  const form = document.querySelector("form");
  expect(form).not.toBeNull();
  if (form) fireEvent.submit(form);
}

describe("ForgotPasswordPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(testEnv)) delete testEnv[key];
    mockedRequestReset.mockResolvedValue({ error: null, data: null } as never);
  });

  afterEach(() => {
    for (const key of Object.keys(testEnv)) delete testEnv[key];
  });

  it("states that email reset is unavailable instead of offering to send a link", () => {
    render(<ForgotPasswordPage />);

    expect(screen.getByRole("heading", { name: "Reset your password" })).toBeInTheDocument();
    expect(
      screen.getByText(/Password reset by email is not available yet during the beta/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "mikaiahranaivoson@gmail.com" })).toHaveAttribute(
      "href",
      "mailto:mikaiahranaivoson@gmail.com",
    );
    expect(screen.getByRole("link", { name: "contact page" })).toHaveAttribute("href", "/contact");
    expect(screen.queryByRole("button", { name: "Send reset link" })).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("you@example.com")).not.toBeInTheDocument();
  });

  it("never requests a reset while delivery is unavailable", () => {
    render(<ForgotPasswordPage />);

    expect(mockedRequestReset).not.toHaveBeenCalled();
  });

  it("wording reflects a temporary outage instead of the beta", () => {
    enableDelivery();
    testEnv.EMAIL_DELIVERY_DISABLED = "true";
    render(<ForgotPasswordPage />);

    expect(
      screen.getByText(/Password reset by email is temporarily unavailable/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send reset link" })).not.toBeInTheDocument();
  });

  it("offers the reset form once delivery is configured", () => {
    enableDelivery();
    render(<ForgotPasswordPage />);

    expect(screen.getByRole("button", { name: "Send reset link" })).toBeInTheDocument();
    expect(
      screen.queryByText(/Password reset by email is not available yet during the beta/),
    ).not.toBeInTheDocument();
  });

  it("requests a reset and shows a generic confirmation", async () => {
    enableDelivery();
    render(<ForgotPasswordPage />);

    submit("member@esiray.test");

    expect(
      await screen.findByText(/If an account exists for member@esiray.test/),
    ).toBeInTheDocument();
    expect(mockedRequestReset).toHaveBeenCalledWith({
      email: "member@esiray.test",
      redirectTo: "/reset-password",
    });
  });

  it("surfaces an API error without revealing whether the account exists", async () => {
    enableDelivery();
    mockedRequestReset.mockResolvedValue({
      error: { message: "Too many requests" },
    } as never);
    render(<ForgotPasswordPage />);

    submit("member@esiray.test");

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many requests");
  });

  it("falls back to a default message for non-Error rejections", async () => {
    enableDelivery();
    mockedRequestReset.mockRejectedValue("weird" as never);
    render(<ForgotPasswordPage />);

    submit("member@esiray.test");

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("An error occurred"));
  });

  it("returns to sign in from the success state", async () => {
    enableDelivery();
    render(<ForgotPasswordPage />);

    submit("member@esiray.test");

    await screen.findByText(/If an account exists for member@esiray.test/);
    expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login");
  });

  it("returns to sign in from the unavailable state", () => {
    render(<ForgotPasswordPage />);

    expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login");
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { env } from "cloudflare:workers";
import "@testing-library/jest-dom/vitest";

const { pushMock, refreshMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  refreshMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
}));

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
  signIn: { email: vi.fn(), social: vi.fn() },
  signUp: { email: vi.fn() },
  signOut: vi.fn(),
  useSession: vi.fn(),
  getSession: vi.fn(),
  authClient: {},
}));

import LoginPage from "@/app/(auth)/login/page";
import { signIn } from "@/lib/auth-client";

const mockedSignInEmail = vi.mocked(signIn.email);
const mockedSignInSocial = vi.mocked(signIn.social);
const testEnv = env as unknown as Record<string, unknown>;

function enableDelivery(): void {
  testEnv.EMAIL = { send: vi.fn(async () => ({ messageId: "msg_1" })) };
  testEnv.EMAIL_FROM = "security@mail.esiray.app";
}

function fillAndSubmit(email: string, password: string): void {
  fireEvent.change(screen.getByPlaceholderText("you@example.com"), {
    target: { value: email },
  });
  fireEvent.change(screen.getByPlaceholderText("Enter your password"), {
    target: { value: password },
  });
  const form = document.querySelector("form");
  expect(form).not.toBeNull();
  if (form) fireEvent.submit(form);
}

describe("LoginPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(testEnv)) delete testEnv[key];
    testEnv.GOOGLE_CLIENT_ID = "client-id.apps.googleusercontent.com";
    testEnv.GOOGLE_CLIENT_SECRET = "client-secret";
    mockedSignInEmail.mockResolvedValue({ error: null, data: null } as never);
    mockedSignInSocial.mockResolvedValue({ error: null, data: null } as never);
  });

  afterEach(() => {
    for (const key of Object.keys(testEnv)) delete testEnv[key];
  });

  it("renders the sign-in form", () => {
    render(<LoginPage />);
    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("you@example.com")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Enter your password")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign In" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Forgot password?" })).toHaveAttribute(
      "href",
      "/forgot-password",
    );
    expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup");
  });

  it("discloses that password reset by email is unavailable", () => {
    render(<LoginPage />);

    expect(
      screen.getByText(/Password reset by email is not available yet during the beta/),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "mikaiahranaivoson@gmail.com" })).toHaveAttribute(
      "href",
      "mailto:mikaiahranaivoson@gmail.com",
    );
  });

  it("hides the reset disclosure once delivery is configured", () => {
    enableDelivery();
    render(<LoginPage />);

    expect(
      screen.queryByText(/Password reset by email is not available yet during the beta/),
    ).not.toBeInTheDocument();
  });

  it("hides Google sign-in when the deployment has no Google credentials", () => {
    delete testEnv.GOOGLE_CLIENT_ID;
    delete testEnv.GOOGLE_CLIENT_SECRET;

    render(<LoginPage />);

    expect(screen.queryByRole("button", { name: "Continue with Google" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign In" })).toBeInTheDocument();
  });

  it("starts Google sign-in with the dashboard callback", async () => {
    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));

    await waitFor(() =>
      expect(mockedSignInSocial).toHaveBeenCalledWith({
        provider: "google",
        callbackURL: "/dashboard",
        errorCallbackURL: "/oauth-error",
      }),
    );
  });

  it("shows an actionable message when Google sign-in is rejected", async () => {
    mockedSignInSocial.mockResolvedValue({
      error: { code: "account_not_linked", message: "account not linked" },
    } as never);

    render(<LoginPage />);
    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Settings → Security");
  });

  it("does not submit the password form when Google sign-in is clicked", async () => {
    render(<LoginPage />);

    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));

    await waitFor(() => expect(mockedSignInSocial).toHaveBeenCalled());
    expect(mockedSignInEmail).not.toHaveBeenCalled();
  });

  it("signs in and navigates to the dashboard", async () => {
    render(<LoginPage />);
    fillAndSubmit("user@esiray.test", "secret123");

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard"));
    expect(mockedSignInEmail).toHaveBeenCalledWith({
      email: "user@esiray.test",
      password: "secret123",
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Sign In" })).toBeEnabled());
  });

  it("shows the API error message without navigating", async () => {
    render(<LoginPage />);
    mockedSignInEmail.mockResolvedValue({
      error: { message: "Invalid credentials" },
    } as never);

    fillAndSubmit("user@esiray.test", "wrong-pass");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Invalid credentials");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("falls back to a default message when the API returns no message", async () => {
    render(<LoginPage />);
    mockedSignInEmail.mockResolvedValue({
      error: { message: "" },
    } as never);

    fillAndSubmit("user@esiray.test", "wrong-pass");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Invalid email or password");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("surfaces thrown network errors", async () => {
    render(<LoginPage />);
    mockedSignInEmail.mockRejectedValue(new Error("Network down"));

    fillAndSubmit("user@esiray.test", "secret123");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Network down");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("handles non-Error rejections", async () => {
    render(<LoginPage />);
    mockedSignInEmail.mockRejectedValue("weird" as never);

    fillAndSubmit("user@esiray.test", "secret123");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("An error occurred");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("clears a previous error before retrying", async () => {
    render(<LoginPage />);
    mockedSignInEmail.mockRejectedValueOnce(new Error("First failure"));
    fillAndSubmit("user@esiray.test", "secret123");
    expect(await screen.findByRole("alert")).toHaveTextContent("First failure");

    mockedSignInEmail.mockResolvedValueOnce({ error: null, data: null } as never);
    fillAndSubmit("user@esiray.test", "secret123");

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard"));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

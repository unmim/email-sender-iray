import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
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

import { SignupForm } from "@/app/(auth)/signup/SignupForm";
import { signIn, signUp } from "@/lib/auth-client";

const mockedSignUpEmail = vi.mocked(signUp.email);
const mockedSignInSocial = vi.mocked(signIn.social);

function renderSignup(googleSignInAvailable = true) {
  return render(<SignupForm googleSignInAvailable={googleSignInAvailable} />);
}

function fillAndSubmit(fields: {
  name: string;
  email: string;
  password: string;
  confirmPassword: string;
}): void {
  fireEvent.change(screen.getByPlaceholderText("John Doe"), {
    target: { value: fields.name },
  });
  fireEvent.change(screen.getByPlaceholderText("you@example.com"), {
    target: { value: fields.email },
  });
  fireEvent.change(screen.getByPlaceholderText("Min. 8 characters"), {
    target: { value: fields.password },
  });
  fireEvent.change(screen.getByPlaceholderText("Repeat your password"), {
    target: { value: fields.confirmPassword },
  });
  const form = document.querySelector("form");
  expect(form).not.toBeNull();
  if (form) fireEvent.submit(form);
}

const VALID = {
  name: "Ada Lovelace",
  email: "ada@esiray.test",
  password: "supersecret",
  confirmPassword: "supersecret",
};

describe("SignupForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedSignUpEmail.mockResolvedValue({ error: null, data: null } as never);
    mockedSignInSocial.mockResolvedValue({ error: null, data: null } as never);
  });

  it("renders the sign-up form", () => {
    renderSignup();
    expect(screen.getByRole("heading", { name: "Create account" })).toBeInTheDocument();
    expect(screen.getByPlaceholderText("John Doe")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Min. 8 characters")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("Repeat your password")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create Account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });

  it("hides Google sign-up when the deployment has no Google credentials", () => {
    renderSignup(false);

    expect(screen.queryByRole("button", { name: "Continue with Google" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create Account" })).toBeInTheDocument();
  });

  it("starts Google sign-up with the dashboard callback", async () => {
    renderSignup();

    fireEvent.click(screen.getByRole("button", { name: "Continue with Google" }));

    await waitFor(() =>
      expect(mockedSignInSocial).toHaveBeenCalledWith({
        provider: "google",
        callbackURL: "/dashboard",
        errorCallbackURL: "/oauth-error",
      }),
    );
    expect(mockedSignUpEmail).not.toHaveBeenCalled();
  });

  it("rejects mismatched passwords before calling the API", async () => {
    renderSignup();
    fillAndSubmit({ ...VALID, confirmPassword: "different-pass" });

    expect(await screen.findByRole("alert")).toHaveTextContent("Passwords do not match");
    expect(mockedSignUpEmail).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("rejects passwords shorter than eight characters", async () => {
    renderSignup();
    fillAndSubmit({ ...VALID, password: "short1", confirmPassword: "short1" });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Password must be at least 8 characters",
    );
    expect(mockedSignUpEmail).not.toHaveBeenCalled();
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("creates the account and navigates to the dashboard", async () => {
    mockedSignUpEmail.mockResolvedValue({
      error: null,
      data: { token: "session-token", user: { id: "user_1" } },
    } as never);

    renderSignup();
    fillAndSubmit(VALID);

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard"));
    expect(mockedSignUpEmail).toHaveBeenCalledWith({
      name: VALID.name,
      email: VALID.email,
      password: VALID.password,
    });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Create Account" })).toBeEnabled(),
    );
  });

  it("asks the user to verify the email when no session is issued", async () => {
    mockedSignUpEmail.mockResolvedValue({
      error: null,
      data: { token: null, user: { id: "user_1" } },
    } as never);

    renderSignup();
    fillAndSubmit(VALID);

    expect(await screen.findByRole("heading", { name: "Check your inbox" })).toBeInTheDocument();
    expect(screen.getByText(VALID.email)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to sign in" })).toHaveAttribute("href", "/login");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("explains that the email is already registered", async () => {
    mockedSignUpEmail.mockResolvedValue({
      error: { code: "USER_ALREADY_EXISTS", message: "User already exists" },
    } as never);

    renderSignup();
    fillAndSubmit(VALID);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "An account with this email already exists. Sign in instead of creating a new one.",
    );
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("shows the API error message without navigating", async () => {
    renderSignup();
    mockedSignUpEmail.mockResolvedValue({
      error: { message: "Password is too weak" },
    } as never);

    fillAndSubmit(VALID);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Password is too weak");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("falls back to a default message when the API returns no message", async () => {
    renderSignup();
    mockedSignUpEmail.mockResolvedValue({
      error: { message: "" },
    } as never);

    fillAndSubmit(VALID);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Failed to create account");
    expect(pushMock).not.toHaveBeenCalled();
  });

  it("handles non-Error rejections", async () => {
    renderSignup();
    mockedSignUpEmail.mockRejectedValue("weird" as never);

    fillAndSubmit(VALID);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("An error occurred");
    expect(pushMock).not.toHaveBeenCalled();
  });
});

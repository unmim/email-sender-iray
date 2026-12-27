import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

const paramsStore = vi.hoisted(() => ({ current: new URLSearchParams() }));

vi.mock("next/navigation", () => ({
  useSearchParams: () => paramsStore.current,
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

import OAuthErrorPage from "@/app/(auth)/oauth-error/page";

function setParams(values: Record<string, string>): void {
  paramsStore.current = new URLSearchParams(values);
}

describe("OAuthErrorPage", () => {
  beforeEach(() => setParams({}));

  it("shows the fallback message when no code is provided", () => {
    render(<OAuthErrorPage />);

    expect(screen.getByRole("heading", { name: "Google sign-in failed" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Google sign-in could not be completed. Please try again.",
    );
  });

  it("explains a cancelled Google consent screen", () => {
    setParams({ error: "access_denied" });
    render(<OAuthErrorPage />);

    expect(screen.getByRole("alert")).toHaveTextContent("Google sign-in was cancelled.");
  });

  it("points an existing password account to Settings → Security", () => {
    setParams({ error: "account_not_linked" });
    render(<OAuthErrorPage />);

    expect(screen.getByRole("alert")).toHaveTextContent("Settings → Security");
    expect(
      screen.getByText(
        "You can still sign in with the email address and password for this account.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to sign in" })).toHaveAttribute("href", "/login");
  });

  it("returns linking failures to the settings page", () => {
    setParams({ error: "unable_to_link_account", flow: "link" });
    render(<OAuthErrorPage />);

    expect(
      screen.getByRole("heading", { name: "Google could not be connected" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to settings" })).toHaveAttribute(
      "href",
      "/dashboard/settings",
    );
    expect(
      screen.queryByText(
        "You can still sign in with the email address and password for this account.",
      ),
    ).not.toBeInTheDocument();
  });
});

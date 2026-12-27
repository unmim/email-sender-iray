import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import HomePage, { metadata } from "@/app/page";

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

describe("HomePage", () => {
  it("exports the canonical positioning metadata", () => {
    expect(metadata.title).toBe("ESIray — Email infrastructure, AI, and automation");
    expect(metadata.description).toContain("one platform");
    expect(metadata.description).toContain("dashboard for everyone");
  });

  it("renders the hero heading and supporting message", () => {
    render(<HomePage />);
    expect(
      screen.getByRole("heading", { level: 1, name: /Create, send, and automate emails/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/A dashboard for everyone and an API for developers/)).toBeVisible();
  });

  it("links the hero calls to action", () => {
    render(<HomePage />);
    expect(screen.getByRole("link", { name: "Create free account" })).toHaveAttribute(
      "href",
      "/signup",
    );
    expect(screen.getByRole("link", { name: "Read the API docs" })).toHaveAttribute(
      "href",
      "/docs",
    );
  });

  it("presents Send, AI Studio, and Automate as one product", () => {
    render(<HomePage />);
    expect(screen.getByRole("heading", { name: "Three modules, one account" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Send" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "AI Studio" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Automate" })).toBeInTheDocument();
  });

  it("states that AI drafts are reviewed before sending", () => {
    render(<HomePage />);
    expect(
      screen.getByText("Nothing is sent automatically — you review and edit first"),
    ).toBeInTheDocument();
  });

  it("distinguishes developer and dashboard audiences", () => {
    render(<HomePage />);
    expect(screen.getByRole("heading", { name: "For developers" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "For dashboard users" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the API reference" })).toHaveAttribute(
      "href",
      "/docs",
    );
  });

  it("renders only implemented capability cards", () => {
    render(<HomePage />);
    for (const title of [
      "Multi-provider routing",
      "Automatic failover",
      "Sending domain checks",
      "Usage tracking",
      "Delivery visibility",
      "Documented REST API",
    ]) {
      expect(screen.getByText(title)).toBeInTheDocument();
    }
  });

  it("does not claim pooled provider free tiers or guaranteed delivery", () => {
    render(<HomePage />);
    expect(screen.queryByText(/free tiers/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/send reliably/i)).not.toBeInTheDocument();
  });

  it("links the closing calls to action", () => {
    render(<HomePage />);
    expect(screen.getByRole("link", { name: "Get started free" })).toHaveAttribute(
      "href",
      "/signup",
    );
    expect(screen.getByRole("link", { name: "View pricing" })).toHaveAttribute("href", "/pricing");
  });

  it("includes the public header with its navigation", () => {
    render(<HomePage />);
    expect(screen.getByRole("link", { name: /ESIray/i })).toHaveAttribute("href", "/");
    expect(screen.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
  });
});

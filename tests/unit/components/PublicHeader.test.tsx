import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import PublicHeader from "../../../src/components/layout/PublicHeader";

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

describe("PublicHeader", () => {
  it("links to the home page with brand", () => {
    render(<PublicHeader />);
    const brand = screen.getByRole("link", { name: /ESIray/i });
    expect(brand).toHaveAttribute("href", "/");
  });

  it("renders navigation links", () => {
    render(<PublicHeader />);
    expect(screen.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
    expect(screen.getByRole("link", { name: "Docs" })).toHaveAttribute("href", "/docs");
  });

  it("renders auth links", () => {
    render(<PublicHeader />);
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup");
  });

  it("keeps the mobile nav closed by default", () => {
    render(<PublicHeader />);
    expect(screen.queryByRole("navigation", { name: "Public mobile" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open menu" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("opens the mobile nav on hamburger press and closes on link press", () => {
    render(<PublicHeader />);
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }));

    const mobileNav = screen.getByRole("navigation", { name: "Public mobile" });
    expect(mobileNav).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close menu" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(mobileNav.querySelector('a[href="/pricing"]')).not.toBeNull();

    fireEvent.click(mobileNav.querySelector('a[href="/pricing"]') as HTMLElement);
    expect(screen.queryByRole("navigation", { name: "Public mobile" })).not.toBeInTheDocument();
  });
});

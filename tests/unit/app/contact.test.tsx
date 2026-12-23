import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import ContactPage, { metadata } from "@/app/contact/page";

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

describe("ContactPage", () => {
  it("exports contact metadata", () => {
    expect(metadata.title).toBe("Contact — ESIray");
    expect(metadata.description).toContain("support, sales, or billing");
  });

  it("renders the contact heading and intro", () => {
    render(<ContactPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Contact us" })).toBeInTheDocument();
    expect(screen.getByText(/refund request/i)).toBeInTheDocument();
  });

  it("offers the three contact channels", () => {
    render(<ContactPage />);
    expect(screen.getByRole("link", { name: /mikaiahranaivoson@gmail.com/ })).toHaveAttribute(
      "href",
      "mailto:mikaiahranaivoson@gmail.com",
    );
    expect(screen.getByRole("link", { name: /Open dashboard/ })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: /View docs/ })).toHaveAttribute("href", "/docs");
  });

  it("links the policy footnotes", () => {
    render(<ContactPage />);
    expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute(
      "href",
      "/terms",
    );
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
      "href",
      "/privacy",
    );
    expect(screen.getByRole("link", { name: "Refund Policy" })).toHaveAttribute("href", "/refund");
  });

  it("includes the public header", () => {
    render(<ContactPage />);
    expect(screen.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");
  });
});

import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import PricingPage, { metadata } from "@/app/pricing/page";
import { PLANS_SEED } from "@/lib/plans-data";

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

describe("PricingPage", () => {
  it("exports pricing metadata", () => {
    expect(metadata.title).toBe("Pricing — ESIray");
    expect(metadata.description).toContain("email volume and limits");
  });

  it("renders every plan tier from the seed data", () => {
    render(<PricingPage />);
    const headings = screen.getAllByRole("heading", { level: 2 });
    expect(headings).toHaveLength(PLANS_SEED.length);
    for (const plan of PLANS_SEED) {
      expect(screen.getByText(plan.name)).toBeInTheDocument();
    }
  });

  it("marks only the pro plan as most popular", () => {
    render(<PricingPage />);
    expect(screen.getAllByText("Most popular")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Choose Pro" })).toHaveAttribute("href", "/signup");
  });

  it("routes each plan call to action to the right destination", () => {
    render(<PricingPage />);
    expect(screen.getByRole("link", { name: "Start free" })).toHaveAttribute("href", "/signup");
    expect(screen.getByRole("link", { name: "Choose Starter" })).toHaveAttribute("href", "/signup");
    expect(screen.getByRole("link", { name: "Contact sales" })).toHaveAttribute("href", "/contact");
  });

  it("formats the enterprise price as a from-price", () => {
    render(<PricingPage />);
    expect(screen.getByText("From $249")).toBeInTheDocument();
    expect(screen.getByText("$19")).toBeInTheDocument();
    expect(screen.getByText("$69")).toBeInTheDocument();
  });

  it("states the hard monthly limit and promises no overage charge", () => {
    render(<PricingPage />);
    expect(screen.getAllByText(/Sending pauses at this volume — no overage charges/)).toHaveLength(
      PLANS_SEED.length,
    );
    expect(screen.getByText(/There are no overage charges/)).toBeInTheDocument();
    expect(screen.queryByText(/Overage:/)).not.toBeInTheDocument();
  });

  it("shows unlimited values and enterprise-only features", () => {
    render(<PricingPage />);
    expect(screen.getAllByText("Unlimited").length).toBeGreaterThanOrEqual(5);
    expect(screen.getAllByText("Audit logs")).toHaveLength(2);
    expect(screen.getByText("Dedicated support")).toBeInTheDocument();
    expect(screen.getByText("Community support")).toBeInTheDocument();
    expect(screen.getAllByText("14 days")).toHaveLength(2); // log retention + schedule horizon for Free
  });

  it("does not advertise unimplemented SSO or SAML", () => {
    render(<PricingPage />);
    expect(screen.queryByText("SSO / SAML")).not.toBeInTheDocument();
  });

  it("links the footer note to contact and terms", () => {
    render(<PricingPage />);
    expect(screen.getByRole("link", { name: "Contact us" })).toHaveAttribute("href", "/contact");
    expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute(
      "href",
      "/terms",
    );
  });
});

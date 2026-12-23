import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import RefundPage, { metadata } from "@/app/refund/page";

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

describe("RefundPage", () => {
  it("exports refund metadata", () => {
    expect(metadata.title).toBe("Refund Policy — ESIray");
    expect(metadata.description).toContain("Paddle as Merchant of Record");
  });

  it("renders the title and last-updated stamp", () => {
    render(<RefundPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Refund Policy" })).toBeInTheDocument();
    expect(screen.getByText("Last updated: September 23, 2026")).toBeInTheDocument();
  });

  it("renders all seven policy sections", () => {
    render(<RefundPage />);
    const sections = screen.getAllByRole("heading", { level: 2 });
    expect(sections).toHaveLength(7);
    expect(
      screen.getByRole("heading", { name: "1. Paddle as Merchant of Record" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "4. Usage Above the Included Volume" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "7. Contact" })).toBeInTheDocument();
  });

  it("states that unused volume is not refunded", () => {
    render(<RefundPage />);
    expect(screen.getByText("No refunds for unused email volume")).toBeInTheDocument();
  });

  it("explains cancellation and free-tier fallback", () => {
    render(<RefundPage />);
    expect(screen.getByText(/Cancellation takes effect at the end/)).toBeInTheDocument();
    expect(screen.getByText(/reverts to Free plan limits/)).toBeInTheDocument();
  });

  it("states that sending pauses at the included volume and that no overage is charged", () => {
    render(<RefundPage />);
    expect(screen.getByText(/does not charge overage fees/)).toBeInTheDocument();
    expect(screen.getByText(/sending pauses until the next billing period/)).toBeInTheDocument();
    expect(screen.queryByText(/already incurred .* are non-refundable/)).not.toBeInTheDocument();
  });

  it("links the refund contact email and contact page", () => {
    render(<RefundPage />);
    const mailLinks = screen.getAllByRole("link", {
      name: "mikaiahranaivoson@gmail.com",
    });
    expect(mailLinks).toHaveLength(2);
    expect(
      mailLinks.every((link) => link.getAttribute("href") === "mailto:mikaiahranaivoson@gmail.com"),
    ).toBe(true);
    expect(screen.getByRole("link", { name: "contact page" })).toHaveAttribute("href", "/contact");
  });
});

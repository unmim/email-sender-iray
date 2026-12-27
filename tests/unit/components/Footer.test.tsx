import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Footer from "../../../src/components/layout/Footer";
import { SOURCE_CODE_URL } from "../../../src/lib/site-links";

const mockPathname = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname(),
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

describe("Footer", () => {
  beforeEach(() => {
    mockPathname.mockReset();
  });

  it("renders legal links on public pages", () => {
    mockPathname.mockReturnValue("/");
    render(<Footer />);
    expect(screen.getByRole("link", { name: "Terms of Service" })).toHaveAttribute(
      "href",
      "/terms",
    );
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
      "href",
      "/privacy",
    );
    expect(screen.getByRole("link", { name: "Refund Policy" })).toHaveAttribute("href", "/refund");
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
  });

  it("renders pricing and account links", () => {
    mockPathname.mockReturnValue("/pricing");
    render(<Footer />);
    expect(screen.getByRole("link", { name: "Pricing" })).toHaveAttribute("href", "/pricing");
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/login");
    expect(screen.getByRole("link", { name: "Sign up" })).toHaveAttribute("href", "/signup");
    expect(screen.getByRole("link", { name: "API Docs" })).toHaveAttribute("href", "/docs");
    expect(screen.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
  });

  it("renders contact email", () => {
    mockPathname.mockReturnValue("/");
    render(<Footer />);
    expect(screen.getByText("mikaiahranaivoson@gmail.com")).toBeInTheDocument();
  });

  it("links the source code repository", () => {
    mockPathname.mockReturnValue("/");
    render(<Footer />);
    const link = screen.getByRole("link", { name: "Source code" });
    expect(link).toHaveAttribute("href", SOURCE_CODE_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("states the copyright notice with the individual holder", () => {
    mockPathname.mockReturnValue("/");
    render(<Footer />);
    expect(screen.getByText(/© \d{4} ESIray — RANAIVOSON Miharintsoa Mikaiah/)).toBeInTheDocument();
  });

  it("renders brand name", () => {
    mockPathname.mockReturnValue("/");
    render(<Footer />);
    expect(screen.getByText("ESIray")).toBeInTheDocument();
  });

  it("returns null on dashboard routes", () => {
    mockPathname.mockReturnValue("/dashboard");
    const { container } = render(<Footer />);
    expect(container).toBeEmptyDOMElement();
  });

  it("returns null on nested dashboard routes", () => {
    mockPathname.mockReturnValue("/dashboard/plans");
    const { container } = render(<Footer />);
    expect(container).toBeEmptyDOMElement();
  });
});

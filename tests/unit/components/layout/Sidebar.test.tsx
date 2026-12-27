import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Sidebar from "../../../../src/components/layout/Sidebar";
import { legalItems, navSections } from "../../../../src/components/layout/nav-config";
import { SOURCE_CODE_URL } from "../../../../src/lib/site-links";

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

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(),
}));

import { usePathname } from "next/navigation";

const mockedUsePathname = vi.mocked(usePathname);

const navItems = navSections.flatMap((section) => section.items);

describe("Sidebar", () => {
  it("renders the org name and tagline", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<Sidebar orgName="Acme" />);
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("Email, AI & automation")).toBeInTheDocument();
  });

  it("defaults org name to ESIray", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<Sidebar />);
    expect(screen.getByText("ESIray")).toBeInTheDocument();
  });

  it("renders all primary nav items", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<Sidebar />);
    for (const item of navItems) {
      expect(screen.getByRole("link", { name: item.label })).toHaveAttribute("href", item.href);
    }
  });

  it("renders the grouped section labels", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<Sidebar />);
    for (const label of ["Send", "AI Studio", "Automate", "API & Providers", "Settings"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });

  it("renders legal links", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<Sidebar />);
    for (const item of legalItems) {
      expect(screen.getByRole("link", { name: item.label })).toHaveAttribute("href", item.href);
    }
  });

  it("links the source code repository", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<Sidebar />);
    const link = screen.getByRole("link", { name: "Source code" });
    expect(link).toHaveAttribute("href", SOURCE_CODE_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("marks the overview link active only on the exact dashboard path", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Organizations" })).not.toHaveAttribute("aria-current");
  });

  it("marks nested paths active", () => {
    mockedUsePathname.mockReturnValue("/dashboard/organizations");
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Organizations" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
  });

  it("keeps the deepest matching route active", () => {
    mockedUsePathname.mockReturnValue("/dashboard/email-messages/compose");
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "Compose" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Delivery History" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("never marks contextual anchor links active", () => {
    mockedUsePathname.mockReturnValue("/dashboard/email-messages/compose");
    render(<Sidebar />);
    expect(screen.getByRole("link", { name: "AI Drafts" })).not.toHaveAttribute("aria-current");
  });
});

import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import MobileNav from "../../../../src/components/layout/MobileNav";
import { legalItems, navSections } from "../../../../src/components/layout/nav-config";
import { SOURCE_CODE_URL } from "../../../../src/lib/site-links";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    onClick,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} onClick={onClick} {...props}>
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

describe("MobileNav", () => {
  it("renders nothing when closed", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    const { container } = render(<MobileNav open={false} onClose={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders menu when open", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<MobileNav open={true} onClose={() => {}} />);
    expect(screen.getByText("Menu")).toBeInTheDocument();
  });

  it("renders all nav and legal links", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<MobileNav open={true} onClose={() => {}} />);
    for (const item of [...navItems, ...legalItems]) {
      expect(screen.getByRole("link", { name: item.label })).toHaveAttribute("href", item.href);
    }
  });

  it("links the source code repository", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    const onClose = vi.fn();
    render(<MobileNav open={true} onClose={onClose} />);
    const link = screen.getByRole("link", { name: "Source code" });
    expect(link).toHaveAttribute("href", SOURCE_CODE_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    fireEvent.click(link);
    expect(onClose).toHaveBeenCalled();
  });

  it("renders grouped section labels", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<MobileNav open={true} onClose={() => {}} />);
    for (const label of ["Overview", "Send", "AI Studio", "Automate", "API & Providers"]) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  });

  it("calls onClose from the close button", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    const onClose = vi.fn();
    render(<MobileNav open={true} onClose={onClose} />);
    const buttons = screen.getAllByRole("button");
    fireEvent.click(buttons[0]!);
    expect(onClose).toHaveBeenCalled();
  });

  it("calls onClose from the overlay backdrop", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    const onClose = vi.fn();
    const { container } = render(<MobileNav open={true} onClose={onClose} />);
    const overlay = container.querySelector(".absolute.inset-0") as HTMLElement;
    fireEvent.click(overlay);
    expect(onClose).toHaveBeenCalled();
  });

  it("calls onClose when a nav link is clicked", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    const onClose = vi.fn();
    render(<MobileNav open={true} onClose={onClose} />);
    fireEvent.click(screen.getByRole("link", { name: "Overview" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("marks the active overview link", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<MobileNav open={true} onClose={() => {}} />);
    const overviewLink = screen.getByRole("link", { name: "Overview" });
    expect(overviewLink.className).toContain("bg-[var(--color-accent)]/10");
  });

  it("marks the active link with aria-current", () => {
    mockedUsePathname.mockReturnValue("/dashboard/api-keys");
    render(<MobileNav open={true} onClose={() => {}} />);
    expect(screen.getByRole("link", { name: "API Keys" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Overview" })).not.toHaveAttribute("aria-current");
  });

  it("exposes dialog semantics while open", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<MobileNav open={true} onClose={() => {}} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleName("Navigation menu");
  });

  it("labels the close button", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<MobileNav open={true} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Close menu" })).toBeInTheDocument();
  });

  it("closes on Escape", () => {
    mockedUsePathname.mockReturnValue("/dashboard");
    const onClose = vi.fn();
    render(<MobileNav open={true} onClose={onClose} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("focuses the first link when opened and restores focus on close", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button type="button" onClick={() => setOpen(true)}>
            Open menu
          </button>
          <MobileNav open={open} onClose={() => setOpen(false)} />
        </>
      );
    }
    mockedUsePathname.mockReturnValue("/dashboard");
    render(<Host />);
    const openButton = screen.getByRole("button", { name: "Open menu" });
    openButton.focus();
    fireEvent.click(openButton);
    expect(screen.getByRole("link", { name: "Overview" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Close menu" }));
    expect(openButton).toHaveFocus();
  });
});

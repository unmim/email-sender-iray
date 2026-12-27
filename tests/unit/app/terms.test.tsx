import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import TermsPage, { metadata } from "@/app/terms/page";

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

describe("TermsPage", () => {
  it("exports terms metadata", () => {
    expect(metadata.title).toBe("Terms of Service — ESIray");
    expect(metadata.description).toContain("email delivery orchestration");
  });

  it("names the holder as an individual operator", () => {
    const { container } = render(<TermsPage />);
    expect(container.textContent).toContain("RANAIVOSON Miharintsoa Mikaiah");
    expect(container.textContent).toContain("an individual");
  });

  it("renders the title and last-updated stamp", () => {
    render(<TermsPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Terms of Service" })).toBeInTheDocument();
    expect(screen.getByText("Last updated: November 14, 2026")).toBeInTheDocument();
  });

  it("renders all eleven sections", () => {
    render(<TermsPage />);
    const sections = screen.getAllByRole("heading", { level: 2 });
    expect(sections).toHaveLength(11);
    expect(screen.getByRole("heading", { name: "1. The Service" })).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "8. Disclaimer of Warranties" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "11. Contact" })).toBeInTheDocument();
  });

  it("names Paddle as the merchant of record", () => {
    render(<TermsPage />);
    expect(screen.getByText("Paddle is the Merchant of Record")).toBeInTheDocument();
  });

  it("requires account holders to be at least 18", () => {
    render(<TermsPage />);
    expect(screen.getByText(/at least 18 years old/)).toBeInTheDocument();
  });

  it("prohibits spam and abuse", () => {
    render(<TermsPage />);
    expect(screen.getByText(/Send spam, unsolicited bulk email/)).toBeInTheDocument();
    expect(screen.getByText(/circumvent usage limits/)).toBeInTheDocument();
  });

  it("makes the user responsible for AI-generated content", () => {
    render(<TermsPage />);
    expect(screen.getByRole("heading", { name: "3.1 AI-Assisted Content" })).toBeInTheDocument();
    expect(screen.getByText(/draft suggestions only/i)).toBeInTheDocument();
    expect(screen.getByText(/you must review it before sending/i)).toBeInTheDocument();
    expect(screen.getByText(/rights and permissions to send that material/i)).toBeInTheDocument();
  });

  it("links the contact email and contact page", () => {
    render(<TermsPage />);
    expect(screen.getByRole("link", { name: "mikaiahranaivoson@gmail.com" })).toHaveAttribute(
      "href",
      "mailto:mikaiahranaivoson@gmail.com",
    );
    expect(screen.getByRole("link", { name: "contact page" })).toHaveAttribute("href", "/contact");
  });
});

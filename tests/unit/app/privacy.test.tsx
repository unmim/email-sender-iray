import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import PrivacyPage, { metadata } from "@/app/privacy/page";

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

describe("PrivacyPage", () => {
  it("exports privacy metadata", () => {
    expect(metadata.title).toBe("Privacy Policy — ESIray");
    expect(metadata.description).toContain("what data we collect");
  });

  it("names the holder as an individual operator", () => {
    const { container } = render(<PrivacyPage />);
    expect(container.textContent).toContain("RANAIVOSON Miharintsoa Mikaiah");
    expect(container.textContent).toContain("(an individual)");
  });

  it("renders the title and last-updated stamp", () => {
    render(<PrivacyPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Privacy Policy" })).toBeInTheDocument();
    expect(screen.getByText("Last updated: November 14, 2026")).toBeInTheDocument();
  });

  it("renders all ten policy sections", () => {
    render(<PrivacyPage />);
    const sections = screen.getAllByRole("heading", { level: 2 });
    expect(sections).toHaveLength(10);
    expect(screen.getByRole("heading", { name: "1. Information We Collect" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "3. Third-Party Services" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "4. AI-Assisted Composition" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "10. Contact" })).toBeInTheDocument();
  });

  it("names the third-party processors", () => {
    render(<PrivacyPage />);
    expect(screen.getByText("Paddle")).toBeInTheDocument();
    expect(screen.getByText("Cloudflare")).toBeInTheDocument();
    expect(screen.getByText("Better Auth")).toBeInTheDocument();
    expect(screen.queryByText("Inngest")).not.toBeInTheDocument();
  });

  it("links contact emails and the contact page", () => {
    render(<PrivacyPage />);
    const mailLinks = screen.getAllByRole("link", {
      name: "mikaiahranaivoson@gmail.com",
    });
    expect(mailLinks.length).toBeGreaterThanOrEqual(2);
    expect(
      mailLinks.every((link) => link.getAttribute("href") === "mailto:mikaiahranaivoson@gmail.com"),
    ).toBe(true);
    expect(screen.getByRole("link", { name: "contact page" })).toHaveAttribute("href", "/contact");
  });

  it("discloses encryption and hashing practices", () => {
    render(<PrivacyPage />);
    expect(screen.getByText(/AES-256-GCM encryption/)).toBeInTheDocument();
    expect(screen.getByText("API keys are stored as SHA-256 hashes only.")).toBeInTheDocument();
  });

  it("discloses what the AI assistant sends and stores", () => {
    render(<PrivacyPage />);
    expect(screen.getByText(/the recipient-profile fields you tick/i)).toBeInTheDocument();
    expect(screen.getByText(/No organization name, recipient email address/i)).toBeInTheDocument();
    expect(screen.getByText(/Generated drafts exist only in your browser/i)).toBeInTheDocument();
    expect(screen.getByText(/billed by that provider to your own account/i)).toBeInTheDocument();
  });

  it("names every AI provider it may send selected context to", () => {
    render(<PrivacyPage />);
    expect(screen.getByText(/Google Gemini, OpenAI, or Anthropic/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Cloudflare Workers AI/).length).toBeGreaterThan(0);
    expect(screen.getByText(/fallback provider you have permitted/i)).toBeInTheDocument();
  });

  it("discloses the recipient-profile image handling rules", () => {
    render(<PrivacyPage />);
    expect(
      screen.getByRole("heading", { name: "4.1 Recipient-Profile Images" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Stored encrypted.")).toBeInTheDocument();
    expect(screen.getByText("Per-file consent.")).toBeInTheDocument();
    expect(screen.getByText(/an image is never partially shared/i)).toBeInTheDocument();
    expect(screen.getByText("Ticked per request.")).toBeInTheDocument();
    expect(screen.getByText(/One file up to 5 MB/)).toBeInTheDocument();
    expect(
      screen.getByText(/private Cloudflare R2 bucket that only this application can reach/),
    ).toBeInTheDocument();
  });

  it("keeps recipient-profile images until the attachment is deleted", () => {
    render(<PrivacyPage />);
    expect(
      screen.getByText(/Recipient-profile images are kept until the attachment is deleted/i),
    ).toBeInTheDocument();
  });
});

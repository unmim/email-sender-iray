import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { EmailPreviewPanel } from "../../../../src/components/email/EmailPreviewPanel";

const HTML = "<p>Hello {{company}},</p>";
const TEXT = "Hello {{company}},";

describe("EmailPreviewPanel", () => {
  it("shows a spinner while loading and no preview content", () => {
    const { container } = render(<EmailPreviewPanel html={HTML} text={TEXT} loading={true} />);
    expect(container.querySelector(".fa-circle-notch")).toBeInTheDocument();
    expect(screen.queryByTitle("Email preview")).not.toBeInTheDocument();
  });

  it("shows the empty state with a hint when there is no content and not loading", () => {
    render(<EmailPreviewPanel html="" text="" loading={false} emptyHint="Write something first" />);
    expect(screen.getByText("Nothing to preview yet.")).toBeInTheDocument();
    expect(screen.getByText("Write something first")).toBeInTheDocument();
  });

  it("renders the HTML in a sandboxed iframe on the visual tab", () => {
    render(<EmailPreviewPanel html={HTML} text={TEXT} loading={false} />);
    const iframe = screen.getByTitle("Email preview");
    expect(iframe).toHaveAttribute("srcdoc", HTML);
    expect(iframe).toHaveAttribute("sandbox", "");
  });

  it("shows the plain-text body when the plain-text tab is selected", () => {
    render(<EmailPreviewPanel html={HTML} text={TEXT} loading={false} />);
    fireEvent.click(screen.getByRole("tab", { name: /plain text/i }));
    expect(screen.getByText(TEXT)).toBeInTheDocument();
    expect(screen.queryByTitle("Email preview")).not.toBeInTheDocument();
  });

  it("shows a fallback note on the plain-text tab when only HTML exists", () => {
    render(<EmailPreviewPanel html={HTML} text="" loading={false} />);
    fireEvent.click(screen.getByRole("tab", { name: /plain text/i }));
    expect(screen.getByText("No plain-text part available.")).toBeInTheDocument();
  });

  it("falls back to the plain-text tab when only a text body exists", () => {
    render(<EmailPreviewPanel html="" text={TEXT} loading={false} />);
    expect(screen.getByText(TEXT)).toBeInTheDocument();
    expect(screen.queryByTitle("Email preview")).not.toBeInTheDocument();
  });
});

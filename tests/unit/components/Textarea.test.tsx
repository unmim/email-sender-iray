import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Textarea from "../../../src/components/ui/Textarea";

describe("Textarea", () => {
  it("renders a textarea element", () => {
    render(<Textarea />);
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("associates the label with the textarea", () => {
    render(<Textarea label="HTML body" />);
    const textarea = screen.getByRole("textbox", { name: "HTML body" });
    expect(textarea).toBeInTheDocument();
    expect(screen.getByText("HTML body")).toHaveAttribute("for", textarea.id);
  });

  it("defaults to 4 rows and respects a custom rows value", () => {
    const { rerender } = render(<Textarea aria-label="Body" />);
    expect(screen.getByRole("textbox")).toHaveAttribute("rows", "4");
    rerender(<Textarea aria-label="Body" rows={12} />);
    expect(screen.getByRole("textbox")).toHaveAttribute("rows", "12");
  });

  it("wires the error message to the textarea", () => {
    render(<Textarea error="Required" />);
    const textarea = screen.getByRole("textbox");
    expect(textarea).toHaveAttribute("aria-invalid", "true");
    expect(textarea).toHaveAccessibleDescription("Required");
    expect(screen.getByText("Required")).toBeInTheDocument();
  });

  it("applies a custom className", () => {
    render(<Textarea aria-label="Body" className="font-mono" />);
    expect(screen.getByRole("textbox")).toHaveClass("font-mono");
  });

  it("does not render a label when not provided", () => {
    render(<Textarea aria-label="Plain" />);
    expect(screen.getByRole("textbox", { name: "Plain" })).toBeInTheDocument();
  });
});

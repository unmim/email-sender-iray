import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { useState } from "react";
import Modal from "../../../src/components/ui/Modal";

function TestHost() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open modal
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Host Modal">
        <button type="button">One</button>
        <button type="button">Two</button>
      </Modal>
    </>
  );
}

describe("Modal", () => {
  it("renders nothing when closed", () => {
    const { container } = render(
      <Modal open={false} onClose={() => {}} title="Test">
        Content
      </Modal>,
    );
    expect(container.innerHTML).toBe("");
  });

  it("renders when open", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Test Modal">
        Modal content
      </Modal>,
    );
    expect(screen.getByText("Test Modal")).toBeInTheDocument();
    expect(screen.getByText("Modal content")).toBeInTheDocument();
  });

  it("renders title", () => {
    render(
      <Modal open={true} onClose={() => {}} title="My Dialog">
        Content
      </Modal>,
    );
    expect(screen.getByText("My Dialog")).toBeInTheDocument();
  });

  it("renders children", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Title">
        <p>Child content</p>
      </Modal>,
    );
    expect(screen.getByText("Child content")).toBeInTheDocument();
  });

  it("calls onClose when close button clicked", () => {
    const onClose = vi.fn();
    render(
      <Modal open={true} onClose={onClose} title="Closeable">
        Content
      </Modal>,
    );
    const closeBtn = screen.getByRole("button");
    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when backdrop clicked", () => {
    const onClose = vi.fn();
    render(
      <Modal open={true} onClose={onClose} title="Backdrop">
        Content
      </Modal>,
    );
    const backdrop = document.querySelector(".bg-black\\/40");
    fireEvent.click(backdrop!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when Escape key pressed", () => {
    const onClose = vi.fn();
    render(
      <Modal open={true} onClose={onClose} title="Escape">
        Content
      </Modal>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("does not call onClose for other keys", () => {
    const onClose = vi.fn();
    render(
      <Modal open={true} onClose={onClose} title="Other Key">
        Content
      </Modal>,
    );
    fireEvent.keyDown(document, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("applies custom className", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Custom" className="custom-modal">
        Content
      </Modal>,
    );
    const modal = document.querySelector(".custom-modal");
    expect(modal).toBeInTheDocument();
  });

  it("has close button with x icon", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Icon">
        Content
      </Modal>,
    );
    const icon = document.querySelector(".fa-xmark");
    expect(icon).toBeInTheDocument();
  });
});

describe("Modal accessibility", () => {
  it("exposes dialog semantics when open", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Semantics">
        Content
      </Modal>,
    );
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAccessibleName("Semantics");
  });

  it("labels the close button", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Labeled">
        Content
      </Modal>,
    );
    expect(screen.getByRole("button", { name: "Close dialog" })).toBeInTheDocument();
  });

  it("supports an optional description via aria-describedby", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Described" descriptionId="desc-1">
        Content
      </Modal>,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-describedby", "desc-1");
  });

  it("focuses the first form field when opened", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Focus">
        <input type="text" />
      </Modal>,
    );
    expect(screen.getByRole("textbox")).toHaveFocus();
  });

  it("focuses the dialog panel when no form field exists", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Panel Focus">
        <p>Plain content</p>
      </Modal>,
    );
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("moves focus from the last focusable back to the first on Tab", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Trap">
        <button type="button">One</button>
        <button type="button">Two</button>
      </Modal>,
    );
    screen.getByRole("button", { name: "Two" }).focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("button", { name: "Close dialog" })).toHaveFocus();
  });

  it("moves focus from the first focusable back to the last on Shift+Tab", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Trap Shift">
        <button type="button">One</button>
        <button type="button">Two</button>
      </Modal>,
    );
    screen.getByRole("button", { name: "Close dialog" }).focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(screen.getByRole("button", { name: "Two" })).toHaveFocus();
  });

  it("keeps focus on the panel when Tab is pressed with no focusable content", () => {
    render(
      <Modal open={true} onClose={() => {}} title="Empty Trap">
        <p>Plain content</p>
      </Modal>,
    );
    fireEvent.keyDown(document, { key: "Tab" });
    expect(screen.getByRole("dialog")).toHaveFocus();
  });

  it("restores focus to the trigger when closed", () => {
    render(<TestHost />);
    const openButton = screen.getByRole("button", { name: "Open modal" });
    openButton.focus();
    fireEvent.click(openButton);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close dialog" }));
    expect(openButton).toHaveFocus();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("locks body scroll while open and releases it on close", () => {
    const { unmount } = render(
      <Modal open={true} onClose={() => {}} title="Scroll">
        Content
      </Modal>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(document.body.style.overflow).toBe("");
  });

  it("releases body scroll when the open prop flips to false", () => {
    const { rerender } = render(
      <Modal open={true} onClose={() => {}} title="Scroll Flip">
        Content
      </Modal>,
    );
    expect(document.body.style.overflow).toBe("hidden");
    rerender(
      <Modal open={false} onClose={() => {}} title="Scroll Flip">
        Content
      </Modal>,
    );
    expect(document.body.style.overflow).toBe("");
  });
});

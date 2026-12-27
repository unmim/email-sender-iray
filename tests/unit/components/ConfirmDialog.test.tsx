import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import ConfirmDialog from "../../../src/components/ui/ConfirmDialog";

function renderDialog(overrides: Partial<React.ComponentProps<typeof ConfirmDialog>> = {}) {
  const onConfirm = vi.fn();
  const onClose = vi.fn();
  const props = {
    open: true,
    title: "Delete provider?",
    message: "This cannot be undone.",
    confirmLabel: "Delete",
    onConfirm,
    onClose,
    ...overrides,
  };
  render(<ConfirmDialog {...props} />);
  return { onConfirm, onClose };
}

describe("ConfirmDialog", () => {
  it("renders title and message when open", () => {
    renderDialog();
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Delete provider?");
    expect(screen.getByText("This cannot be undone.")).toBeInTheDocument();
  });

  it("renders nothing when closed", () => {
    const { container } = render(
      <ConfirmDialog
        open={false}
        title="Hidden"
        message="None"
        onConfirm={() => {}}
        onClose={() => {}}
      />,
    );
    expect(container.innerHTML).toBe("");
  });

  it("describes the dialog with the message", () => {
    renderDialog();
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription("This cannot be undone.");
  });

  it("calls onConfirm when the confirm button is clicked", () => {
    const { onConfirm, onClose } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("calls onClose when the cancel button is clicked", () => {
    const { onConfirm, onClose } = renderDialog();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("uses custom confirm and cancel labels", () => {
    renderDialog({ confirmLabel: "Revoke", cancelLabel: "Keep" });
    expect(screen.getByRole("button", { name: "Revoke" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Keep" })).toBeInTheDocument();
  });

  it("disables actions while loading", () => {
    renderDialog({ loading: true });
    expect(screen.getByRole("button", { name: "Delete" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("does not close via Escape or backdrop while loading", () => {
    const { onClose } = renderDialog({ loading: true });
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(document.querySelector(".bg-black\\/40")!);
    expect(onClose).not.toHaveBeenCalled();
  });
});

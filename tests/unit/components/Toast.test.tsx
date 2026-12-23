import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { ToastProvider, useToast } from "../../../src/components/ui/Toast";

function ToastButton() {
  const { showToast } = useToast();
  return (
    <button type="button" onClick={() => showToast("Saved!")}>
      Save
    </button>
  );
}

function renderHost() {
  render(
    <ToastProvider>
      <ToastButton />
    </ToastProvider>,
  );
}

describe("ToastProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("throws when useToast is used outside the provider", () => {
    function Outside() {
      useToast();
      return null;
    }
    expect(() => render(<Outside />)).toThrow("useToast must be used within a ToastProvider");
  });

  it("renders children", () => {
    renderHost();
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
  });

  it("shows a toast after an action", () => {
    renderHost();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Saved!")).toBeInTheDocument();
  });

  it("renders a polite live region for screen readers", () => {
    renderHost();
    expect(screen.getByRole("region", { name: "Notifications" })).toHaveAttribute(
      "aria-live",
      "polite",
    );
  });

  it("auto-dismisses after the timeout", () => {
    renderHost();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Saved!")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(4100);
    });
    expect(screen.queryByText("Saved!")).not.toBeInTheDocument();
  });

  it("can be dismissed manually", () => {
    renderHost();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Saved!")).not.toBeInTheDocument();
  });

  it("styles the error variant distinctly", () => {
    function ErrorButton() {
      const { showToast } = useToast();
      return (
        <button type="button" onClick={() => showToast("Failed", "error")}>
          Fail
        </button>
      );
    }
    render(
      <ToastProvider>
        <ErrorButton />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Fail" }));
    const toast = screen.getByText("Failed").parentElement!;
    expect(toast).toHaveClass("border-red-200", "bg-red-50");
  });
});

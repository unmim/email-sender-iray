import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Spinner from "../../../src/components/ui/Spinner";

describe("Spinner", () => {
  it("renders spinner icon", () => {
    const { container } = render(<Spinner />);
    const icon = container.querySelector("i");
    expect(icon).toBeInTheDocument();
    expect(icon).toHaveClass("fa-solid", "fa-circle-notch", "fa-spin");
  });

  it("applies default md size", () => {
    const { container } = render(<Spinner />);
    expect(container.querySelector("i")).toHaveClass("h-6", "w-6");
  });

  it("applies sm size", () => {
    const { container } = render(<Spinner size="sm" />);
    expect(container.querySelector("i")).toHaveClass("h-4", "w-4");
  });

  it("applies lg size", () => {
    const { container } = render(<Spinner size="lg" />);
    expect(container.querySelector("i")).toHaveClass("h-8", "w-8");
  });

  it("applies accent color", () => {
    const { container } = render(<Spinner />);
    expect(container.querySelector("i")).toHaveClass("text-[var(--color-accent)]");
  });

  it("applies custom className", () => {
    const { container } = render(<Spinner className="custom" />);
    expect(container.querySelector("i")).toHaveClass("custom");
  });
});

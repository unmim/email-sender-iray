import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import LoadingState from "../../../src/components/ui/LoadingState";

describe("LoadingState", () => {
  it("renders a status role so screen readers announce loading", () => {
    render(<LoadingState />);
    expect(document.querySelector('[role="status"]')).toBeInTheDocument();
  });

  it("renders the spinner icon centered with padding", () => {
    const { container } = render(<LoadingState />);
    const wrapper = container.firstChild as HTMLElement;
    expect(wrapper).toHaveClass("flex", "items-center", "justify-center", "py-12");
    expect(wrapper.querySelector(".fa-circle-notch")).toBeInTheDocument();
  });

  it("appends a custom className", () => {
    const { container } = render(<LoadingState className="extra" />);
    expect(container.firstChild).toHaveClass("extra");
  });
});

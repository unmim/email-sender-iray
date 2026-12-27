import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Alert from "../../../src/components/ui/Alert";

describe("Alert", () => {
  it("renders children", () => {
    render(<Alert>Something happened</Alert>);
    expect(screen.getByText("Something happened")).toBeInTheDocument();
  });

  it("renders with title", () => {
    render(<Alert title="Error">Details here</Alert>);
    expect(screen.getByText("Error")).toBeInTheDocument();
    expect(screen.getByText("Details here")).toBeInTheDocument();
  });

  it("uses polite status role for the default info variant", () => {
    render(<Alert>Info text</Alert>);
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("uses assertive alert role for the error variant", () => {
    render(<Alert variant="error">Error text</Alert>);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("uses assertive alert role for the warning variant", () => {
    render(<Alert variant="warning">Warning text</Alert>);
    expect(screen.getByRole("alert")).toBeInTheDocument();
  });

  it("uses polite status role for the success variant", () => {
    render(<Alert variant="success">Saved</Alert>);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("applies info variant by default", () => {
    const { container } = render(<Alert>Info</Alert>);
    expect(container.firstChild).toHaveClass("bg-blue-50", "border-blue-200", "text-blue-800");
  });

  it("applies error variant", () => {
    const { container } = render(<Alert variant="error">Error</Alert>);
    expect(container.firstChild).toHaveClass("bg-red-50", "border-red-200", "text-red-800");
  });

  it("applies success variant", () => {
    const { container } = render(<Alert variant="success">Success</Alert>);
    expect(container.firstChild).toHaveClass("bg-green-50", "border-green-200", "text-green-800");
  });

  it("applies warning variant", () => {
    const { container } = render(<Alert variant="warning">Warning</Alert>);
    expect(container.firstChild).toHaveClass(
      "bg-yellow-50",
      "border-yellow-200",
      "text-yellow-800",
    );
  });

  it("renders icon for each variant", () => {
    const { container } = render(<Alert variant="error">Error</Alert>);
    const icon = container.querySelector("i");
    expect(icon).toHaveClass("fa-circle-exclamation");
  });

  it("renders correct icon for success", () => {
    const { container } = render(<Alert variant="success">Success</Alert>);
    expect(container.querySelector("i")).toHaveClass("fa-circle-check");
  });

  it("renders title only when provided", () => {
    const { container } = render(<Alert>No Title</Alert>);
    const title = container.querySelector(".font-medium");
    expect(title).not.toBeInTheDocument();
  });

  it("applies custom className", () => {
    const { container } = render(<Alert className="custom">Custom</Alert>);
    expect(container.firstChild).toHaveClass("custom");
  });
});

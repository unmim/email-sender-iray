import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Badge from "../../../src/components/ui/Badge";

describe("Badge", () => {
  it("renders children", () => {
    render(<Badge>Active</Badge>);
    expect(screen.getByText("Active")).toBeInTheDocument();
  });

  it("applies default gray color", () => {
    render(<Badge>Gray</Badge>);
    expect(screen.getByText("Gray")).toHaveClass("bg-gray-100", "text-gray-600");
  });

  it("applies green color", () => {
    render(<Badge color="green">Green</Badge>);
    expect(screen.getByText("Green")).toHaveClass("bg-green-100", "text-green-800");
  });

  it("applies red color", () => {
    render(<Badge color="red">Red</Badge>);
    expect(screen.getByText("Red")).toHaveClass("bg-red-100", "text-red-800");
  });

  it("applies yellow color", () => {
    render(<Badge color="yellow">Yellow</Badge>);
    expect(screen.getByText("Yellow")).toHaveClass("bg-yellow-100", "text-yellow-800");
  });

  it("applies blue color", () => {
    render(<Badge color="blue">Blue</Badge>);
    expect(screen.getByText("Blue")).toHaveClass("bg-blue-100", "text-blue-800");
  });

  it("applies indigo color", () => {
    render(<Badge color="indigo">Indigo</Badge>);
    expect(screen.getByText("Indigo")).toHaveClass("bg-indigo-100", "text-indigo-800");
  });

  it("shows dot when dot prop is true", () => {
    const { container } = render(
      <Badge color="green" dot>
        With Dot
      </Badge>,
    );
    const dot = container.querySelector('[class*="h-1.5"]');
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveClass("bg-green-500");
  });

  it("renders the indigo dot instead of falling back to gray", () => {
    const { container } = render(
      <Badge color="indigo" dot>
        Indigo Dot
      </Badge>,
    );
    const dot = container.querySelector('[class*="h-1.5"]');
    expect(dot).toBeInTheDocument();
    expect(dot).toHaveClass("bg-indigo-500");
    expect(dot).not.toHaveClass("bg-gray-500");
  });

  it("does not show dot by default", () => {
    const { container } = render(<Badge>No Dot</Badge>);
    const dots = container.querySelectorAll('[class*="h-1.5"]');
    expect(dots.length).toBe(0);
  });

  it("applies custom className", () => {
    render(<Badge className="custom">Custom</Badge>);
    expect(screen.getByText("Custom")).toHaveClass("custom");
  });

  it("falls back to gray for unknown color", () => {
    render(<Badge color={"unknown" as never}>Unknown</Badge>);
    expect(screen.getByText("Unknown")).toHaveClass("bg-gray-100");
  });
});

import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Card from "../../../src/components/ui/Card";

describe("Card", () => {
  it("renders children", () => {
    render(<Card>Content</Card>);
    expect(screen.getByText("Content")).toBeInTheDocument();
  });

  it("applies custom className", () => {
    const { container } = render(<Card className="custom-class">Content</Card>);
    expect(container.firstChild).toHaveClass("custom-class");
    expect(container.firstChild).toHaveClass("rounded-xl");
  });

  it("passes additional props", () => {
    const { container } = render(<Card data-testid="card">Content</Card>);
    expect(container.firstChild).toHaveAttribute("data-testid", "card");
  });

  it("has default styling", () => {
    const { container } = render(<Card>Content</Card>);
    expect(container.firstChild).toHaveClass("border", "border-gray-200", "bg-white", "shadow-sm");
  });
});

describe("Card.Header", () => {
  it("renders header content", () => {
    render(
      <Card>
        <Card.Header>Title</Card.Header>
      </Card>,
    );
    expect(screen.getByText("Title")).toBeInTheDocument();
  });

  it("applies custom className", () => {
    const { container } = render(
      <Card>
        <Card.Header className="header-custom">Title</Card.Header>
      </Card>,
    );
    const header = container.querySelector(".header-custom");
    expect(header).toBeInTheDocument();
    expect(header).toHaveClass("border-b", "px-6", "py-4");
  });
});

describe("Card.Body", () => {
  it("renders body content", () => {
    render(
      <Card>
        <Card.Body>Body text</Card.Body>
      </Card>,
    );
    expect(screen.getByText("Body text")).toBeInTheDocument();
  });

  it("applies custom className", () => {
    const { container } = render(
      <Card>
        <Card.Body className="body-custom">Body</Card.Body>
      </Card>,
    );
    const body = container.querySelector(".body-custom");
    expect(body).toBeInTheDocument();
    expect(body).toHaveClass("px-6", "py-4");
  });
});

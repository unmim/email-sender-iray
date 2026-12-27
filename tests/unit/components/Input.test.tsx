import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Input from "../../../src/components/ui/Input";

describe("Input", () => {
  it("renders input element", () => {
    render(<Input placeholder="Enter text" />);
    expect(screen.getByPlaceholderText("Enter text")).toBeInTheDocument();
  });

  it("renders with label", () => {
    const { container } = render(<Input label="Email" />);
    expect(screen.getByText("Email")).toBeInTheDocument();
    expect(container.querySelector("input")).toBeInTheDocument();
  });

  it("does not render label when not provided", () => {
    const { container } = render(<Input />);
    expect(container.querySelector("label")).not.toBeInTheDocument();
  });

  it("renders error message", () => {
    render(<Input error="Required field" />);
    expect(screen.getByText("Required field")).toBeInTheDocument();
  });

  it("applies error styling", () => {
    render(<Input error="Error" />);
    const input = screen.getByRole("textbox");
    expect(input).toHaveClass("border-red-500");
  });

  it("does not render error when not provided", () => {
    const { container } = render(<Input />);
    expect(container.querySelector("p")).not.toBeInTheDocument();
  });

  it("renders with icon", () => {
    render(<Input icon="fa-search" />);
    const icon = document.querySelector(".fa-search");
    expect(icon).toBeInTheDocument();
    expect(icon).toHaveClass("fa-solid");
  });

  it("applies icon padding", () => {
    render(<Input icon="fa-search" />);
    const input = screen.getByRole("textbox");
    expect(input).toHaveClass("pl-10");
  });

  it("does not apply icon padding without icon", () => {
    render(<Input />);
    const input = screen.getByRole("textbox");
    expect(input.className).not.toContain("pl-10");
  });

  it("handles value change", () => {
    const onChange = vi.fn();
    render(<Input onChange={onChange} />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "hello" } });
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("renders with type password", () => {
    const { container } = render(<Input type="password" />);
    const input = container.querySelector('input[type="password"]');
    expect(input).toBeInTheDocument();
  });

  it("disables input", () => {
    render(<Input disabled />);
    expect(screen.getByRole("textbox")).toBeDisabled();
  });

  it("applies custom className", () => {
    render(<Input className="custom-input" />);
    expect(screen.getByRole("textbox")).toHaveClass("custom-input");
  });

  it("forwards ref", () => {
    const ref = { current: null };
    render(<Input ref={ref} />);
    expect(ref.current).toBeInstanceOf(HTMLInputElement);
  });

  it("passes additional props", () => {
    render(<Input data-testid="custom-input" maxLength={50} />);
    const input = screen.getByTestId("custom-input");
    expect(input).toHaveAttribute("maxLength", "50");
  });

  it("associates the label with the input", () => {
    render(<Input label="Email" />);
    const input = screen.getByRole("textbox", { name: "Email" });
    expect(screen.getByText("Email")).toHaveAttribute("for", input.id);
  });

  it("respects an explicit id for the label association", () => {
    render(<Input id="login-email" label="Email" />);
    expect(screen.getByRole("textbox")).toHaveAttribute("id", "login-email");
    expect(screen.getByText("Email")).toHaveAttribute("for", "login-email");
  });

  it("wires the error to aria-invalid and aria-describedby", () => {
    render(<Input label="Email" error="Enter a valid email" />);
    const input = screen.getByRole("textbox", { name: "Email" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Enter a valid email");
  });

  it("renders a hint and links it via aria-describedby", () => {
    render(<Input label="API key" hint="Found in your provider dashboard" />);
    const input = screen.getByRole("textbox", { name: "API key" });
    expect(input).toHaveAccessibleDescription("Found in your provider dashboard");
    expect(screen.getByText("Found in your provider dashboard")).toBeInTheDocument();
  });
});

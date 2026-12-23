import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Select from "../../../src/components/ui/Select";

describe("Select", () => {
  it("renders a select element with options", () => {
    render(
      <Select>
        <option value="a">Alpha</option>
        <option value="b">Beta</option>
      </Select>,
    );
    expect(screen.getByRole("combobox")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Alpha" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Beta" })).toBeInTheDocument();
  });

  it("associates the label with the select", () => {
    render(
      <Select label="Organization">
        <option value="org-1">Acme</option>
      </Select>,
    );
    const select = screen.getByRole("combobox", { name: "Organization" });
    expect(select).toBeInTheDocument();
    expect(screen.getByText("Organization")).toHaveAttribute("for", select.id);
  });

  it("does not render a label when not provided", () => {
    render(
      <Select aria-label="Status">
        <option value="active">Active</option>
      </Select>,
    );
    expect(screen.getByRole("combobox", { name: "Status" })).toBeInTheDocument();
  });

  it("is full width by default and can opt out", () => {
    const { rerender } = render(
      <Select aria-label="A">
        <option>a</option>
      </Select>,
    );
    expect(screen.getByRole("combobox")).toHaveClass("w-full");
    rerender(
      <Select aria-label="A" fullWidth={false}>
        <option>a</option>
      </Select>,
    );
    expect(screen.getByRole("combobox")).not.toHaveClass("w-full");
  });

  it("wires the error message to the select", () => {
    render(
      <Select error="Pick one">
        <option>a</option>
      </Select>,
    );
    const select = screen.getByRole("combobox");
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveAccessibleDescription("Pick one");
    expect(screen.getByText("Pick one")).toBeInTheDocument();
  });

  it("respects an explicit id", () => {
    render(
      <Select id="fixed-id" label="Role">
        <option>member</option>
      </Select>,
    );
    expect(screen.getByRole("combobox")).toHaveAttribute("id", "fixed-id");
    expect(screen.getByText("Role")).toHaveAttribute("for", "fixed-id");
  });

  it("applies a custom className", () => {
    render(
      <Select aria-label="A" className="custom-select">
        <option>a</option>
      </Select>,
    );
    expect(screen.getByRole("combobox")).toHaveClass("custom-select");
  });
});

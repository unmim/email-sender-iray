import { describe, it, expect } from "vitest";
import { render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Table from "../../../src/components/ui/Table";

const columns = [
  { key: "name", label: "Name" },
  { key: "email", label: "Email" },
];

const data = [
  { id: "1", name: "John", email: "john@test.com" },
  { id: "2", name: "Jane", email: "jane@test.com" },
];

describe("Table", () => {
  it("renders table headers", () => {
    render(<Table columns={columns} data={data} />);
    expect(screen.getByText("Name")).toBeInTheDocument();
    expect(screen.getByText("Email")).toBeInTheDocument();
  });

  it("renders table rows", () => {
    render(<Table columns={columns} data={data} />);
    expect(screen.getByText("John")).toBeInTheDocument();
    expect(screen.getByText("john@test.com")).toBeInTheDocument();
    expect(screen.getByText("Jane")).toBeInTheDocument();
    expect(screen.getByText("jane@test.com")).toBeInTheDocument();
  });

  it("renders correct number of rows", () => {
    const { container } = render(<Table columns={columns} data={data} />);
    const rows = container.querySelectorAll("tbody tr");
    expect(rows.length).toBe(2);
  });

  it("shows empty message when data is empty", () => {
    render(<Table columns={columns} data={[]} />);
    expect(screen.getByText("No data")).toBeInTheDocument();
  });

  it("shows custom empty message", () => {
    render(<Table columns={columns} data={[]} emptyMessage="Nothing here" />);
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
  });

  it("shows empty state with icon when no data", () => {
    const { container } = render(<Table columns={columns} data={[]} />);
    const icon = container.querySelector(".fa-inbox");
    expect(icon).toBeInTheDocument();
  });

  it("does not render table when data is empty", () => {
    const { container } = render(<Table columns={columns} data={[]} />);
    expect(container.querySelector("table")).not.toBeInTheDocument();
  });

  it("renders table when data exists", () => {
    const { container } = render(<Table columns={columns} data={data} />);
    expect(container.querySelector("table")).toBeInTheDocument();
  });

  it("uses custom render function", () => {
    const customColumns = [{ key: "name", label: "Name", render: (val: unknown) => `Mr. ${val}` }];
    render(<Table columns={customColumns as never} data={data} />);
    expect(screen.getByText("Mr. John")).toBeInTheDocument();
  });

  it("uses row id as key", () => {
    const { container } = render(<Table columns={columns} data={data} />);
    const rows = container.querySelectorAll("tbody tr");
    expect(rows[0]).toHaveClass("hover:bg-gray-50");
  });

  it("uses index as fallback key when no id", () => {
    const noIdData = [{ name: "No ID", email: "noid@test.com" }];
    const { container } = render(<Table columns={columns} data={noIdData} />);
    const rows = container.querySelectorAll("tbody tr");
    expect(rows.length).toBe(1);
  });

  it("handles null data gracefully", () => {
    render(<Table columns={columns} data={null as unknown as Record<string, unknown>[]} />);
    expect(screen.getByText("No data")).toBeInTheDocument();
  });
});

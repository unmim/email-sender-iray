import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import Header from "../../../../src/components/layout/Header";

const { pushMock, refreshMock, signOutMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  refreshMock: vi.fn(),
  signOutMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, refresh: refreshMock }),
}));

vi.mock("@/lib/auth-client", () => ({
  signOut: signOutMock,
}));

vi.mock("@/components/auth/SessionProvider", () => ({
  useAuth: vi.fn(),
}));

import { useAuth } from "@/components/auth/SessionProvider";
import { signOut } from "@/lib/auth-client";

const mockedUseAuth = vi.mocked(useAuth);
const mockedSignOut = vi.mocked(signOut);

function mockUser(): void {
  mockedUseAuth.mockReturnValue({
    user: {
      name: "Ada Lovelace",
      email: "ada@esiray.test",
    },
  } as unknown as ReturnType<typeof useAuth>);
}

describe("Header", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockUser();
  });

  it("renders the title as plain chrome text, not a heading", () => {
    render(<Header title="Dashboard" onMenuClick={() => {}} />);
    expect(screen.getByText("Dashboard")).toBeInTheDocument();
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
  });

  it("shows initials from the user name", () => {
    render(<Header title="Keys" onMenuClick={() => {}} />);
    expect(screen.getByText("AL")).toBeInTheDocument();
  });

  it("falls back to U when there is no user name", () => {
    mockedUseAuth.mockReturnValue({
      user: null,
    } as unknown as ReturnType<typeof useAuth>);

    render(<Header title="Keys" onMenuClick={() => {}} />);
    expect(screen.getByText("U")).toBeInTheDocument();
  });

  it("invokes onMenuClick when the navigation button is pressed", () => {
    const onMenuClick = vi.fn();
    render(<Header title="Usage" onMenuClick={onMenuClick} />);
    fireEvent.click(screen.getByRole("button", { name: "Toggle navigation" }));
    expect(onMenuClick).toHaveBeenCalledTimes(1);
  });

  it("exposes the navigation expanded state on the hamburger", () => {
    render(<Header title="Dashboard" onMenuClick={() => {}} navOpen />);
    expect(screen.getByRole("button", { name: "Toggle navigation" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });

  it("opens the account menu on avatar click showing user info and sign out", () => {
    render(<Header title="Dashboard" onMenuClick={() => {}} />);
    expect(screen.queryByRole("button", { name: /sign out/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));

    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("ada@esiray.test")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /sign out/i })).toBeInTheDocument();
  });

  it("reflects the menu open state via aria-expanded", () => {
    render(<Header title="Dashboard" onMenuClick={() => {}} />);
    const trigger = screen.getByRole("button", { name: "Account menu" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
  });

  it("signs out and navigates to login when sign out is clicked", async () => {
    mockedSignOut.mockResolvedValue(undefined);
    render(<Header title="Dashboard" onMenuClick={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    fireEvent.click(screen.getByRole("button", { name: /sign out/i }));

    await waitFor(() => {
      expect(mockedSignOut).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/login");
    });
  });

  it("closes the account menu on backdrop click", () => {
    render(<Header title="Dashboard" onMenuClick={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.getByRole("button", { name: /sign out/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close account menu" }));
    expect(screen.queryByRole("button", { name: /sign out/i })).not.toBeInTheDocument();
  });

  it("closes the account menu when Escape is pressed", () => {
    render(<Header title="Dashboard" onMenuClick={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.getByRole("button", { name: /sign out/i })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("button", { name: /sign out/i })).not.toBeInTheDocument();
  });
});

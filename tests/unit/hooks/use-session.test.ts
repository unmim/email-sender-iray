import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useSession } from "../../../src/hooks/use-session";

vi.mock("@/lib/auth-client", () => ({
  useSession: vi.fn(),
}));

import { useSession as useBetterAuthSession } from "@/lib/auth-client";

const mockedBetterAuth = vi.mocked(useBetterAuthSession);

describe("useSession", () => {
  it("returns null session and user when logged out", () => {
    mockedBetterAuth.mockReturnValue({
      data: null,
      isPending: false,
      error: null,
    } as unknown as ReturnType<typeof useBetterAuthSession>);

    const { result } = renderHook(() => useSession());
    expect(result.current.session).toBeNull();
    expect(result.current.user).toBeNull();
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.isPending).toBe(false);
    expect(result.current.error).toBeNull();
  });

  it("maps authenticated session payload", () => {
    const data = {
      session: { id: "sess_1", expiresAt: "2027-01-01" },
      user: { id: "user_1", email: "a@b.com" },
    };
    mockedBetterAuth.mockReturnValue({
      data,
      isPending: false,
      error: null,
    } as unknown as ReturnType<typeof useBetterAuthSession>);

    const { result } = renderHook(() => useSession());
    expect(result.current.session).toEqual(data.session);
    expect(result.current.user).toEqual(data.user);
    expect(result.current.isAuthenticated).toBe(true);
  });

  it("surfaces pending state and error", () => {
    const error = new Error("network");
    mockedBetterAuth.mockReturnValue({
      data: undefined,
      isPending: true,
      error,
    } as unknown as ReturnType<typeof useBetterAuthSession>);

    const { result } = renderHook(() => useSession());
    expect(result.current.isPending).toBe(true);
    expect(result.current.error).toBe(error);
    expect(result.current.isAuthenticated).toBe(false);
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";
import { createMockRequest } from "../helpers/request";

vi.mock("next/server", () => ({
  NextResponse: {
    redirect: vi.fn((url: URL | string) => ({
      status: 307,
      url: typeof url === "string" ? url : url.toString(),
      headers: { get: () => (typeof url === "string" ? url : url.toString()) },
    })),
    next: vi.fn(() => ({
      status: 200,
      headers: {},
    })),
  },
}));

import { NextResponse } from "next/server";
import { proxy } from "../../src/proxy";

const mockedRedirect = NextResponse.redirect as ReturnType<typeof vi.fn>;
const mockedNext = NextResponse.next as ReturnType<typeof vi.fn>;

describe("proxy", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("protected routes (no session cookie)", () => {
    it("redirects /dashboard to /login when no cookie", async () => {
      const request = createMockRequest("/dashboard") as unknown as NextRequest;
      const response = await proxy(request);

      expect(mockedRedirect).toHaveBeenCalled();
      expect(response.url).toContain("/login");
      expect(response.url).toContain("callbackUrl=%2Fdashboard");
    });

    it("redirects /dashboard/api-keys to /login when no cookie", async () => {
      const request = createMockRequest("/dashboard/api-keys") as unknown as NextRequest;
      const response = await proxy(request);

      expect(mockedRedirect).toHaveBeenCalled();
      expect(response.url).toContain("/login");
      expect(response.url).toContain("callbackUrl=%2Fdashboard%2Fapi-keys");
    });

    it("redirects deeply nested dashboard routes", async () => {
      const request = createMockRequest("/dashboard/settings/billing") as unknown as NextRequest;
      await proxy(request);

      expect(mockedRedirect).toHaveBeenCalled();
    });
  });

  describe("protected routes (with session cookie)", () => {
    it("passes through when session cookie exists", async () => {
      const request = createMockRequest("/dashboard", {
        cookies: ["better-auth.session_token=test-token-value"],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
      expect(mockedRedirect).not.toHaveBeenCalled();
    });

    it("passes through for nested dashboard routes", async () => {
      const request = createMockRequest("/dashboard/api-keys", {
        cookies: ["better-auth.session_token=test-token-value"],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
    });
  });

  describe("auth routes (logged in user)", () => {
    it("redirects /login to /dashboard when cookie exists", async () => {
      const request = createMockRequest("/login", {
        cookies: ["better-auth.session_token=test-token-value"],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedRedirect).toHaveBeenCalled();
      expect(mockedRedirect.mock.calls[0]![0].toString()).toContain("/dashboard");
    });

    it("redirects /signup to /dashboard when cookie exists", async () => {
      const request = createMockRequest("/signup", {
        cookies: ["better-auth.session_token=test-token-value"],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedRedirect).toHaveBeenCalled();
      expect(mockedRedirect.mock.calls[0]![0].toString()).toContain("/dashboard");
    });
  });

  describe("auth routes (logged out user)", () => {
    it("passes through /login when no cookie", async () => {
      const request = createMockRequest("/login") as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
      expect(mockedRedirect).not.toHaveBeenCalled();
    });

    it("passes through /signup when no cookie", async () => {
      const request = createMockRequest("/signup") as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
    });
  });

  describe("non-protected routes", () => {
    it("passes through root path", async () => {
      const request = createMockRequest("/") as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
    });

    it("passes through API routes (not matched by matcher)", async () => {
      const request = createMockRequest("/api/auth/sign-in") as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
    });
  });

  describe("cookie detection", () => {
    it("detects session cookie with different values", async () => {
      const request = createMockRequest("/dashboard", {
        cookies: ["better-auth.session_token=abc123"],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
    });

    it("rejects requests with non-session cookies", async () => {
      const request = createMockRequest("/dashboard", {
        cookies: ["other_cookie=value"],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedRedirect).toHaveBeenCalled();
    });

    it("does not treat a lookalike cookie name as a session", async () => {
      const request = createMockRequest("/dashboard", {
        cookies: ["not-better-auth.session_token=abc123", "xbetter-auth.session_token=abc123"],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedRedirect).toHaveBeenCalled();
    });

    it("accepts the secure-prefixed production session cookie", async () => {
      const request = createMockRequest("/dashboard", {
        cookies: ["__Secure-better-auth.session_token=abc123"],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
      expect(mockedRedirect).not.toHaveBeenCalled();
    });

    it("treats an empty session cookie as signed out", async () => {
      const request = createMockRequest("/dashboard", {
        cookies: ["better-auth.session_token="],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedRedirect).toHaveBeenCalled();
    });

    it("finds the session cookie among unrelated cookies", async () => {
      const request = createMockRequest("/dashboard", {
        cookies: ["theme=dark", "better-auth.session_token=abc123", "locale=en"],
      }) as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
    });

    it("does not protect paths that merely start with the route text", async () => {
      const request = createMockRequest("/dashboard-preview") as unknown as NextRequest;
      await proxy(request);

      expect(mockedNext).toHaveBeenCalled();
      expect(mockedRedirect).not.toHaveBeenCalled();
    });
  });
});

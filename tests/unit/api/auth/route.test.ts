import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: { __auth: true } }));

const { nextJsHandlers } = vi.hoisted(() => ({
  nextJsHandlers: {
    GET: vi.fn(() => Promise.resolve(new Response("get", { status: 200 }))),
    POST: vi.fn(() => Promise.resolve(new Response("post", { status: 200 }))),
  },
}));

vi.mock("better-auth/next-js", () => ({
  toNextJsHandler: vi.fn(() => nextJsHandlers),
}));

vi.mock("@/lib/auth-rate-limit", () => ({
  guardAuthRequest: vi.fn(),
}));

import { guardAuthRequest } from "@/lib/auth-rate-limit";
import { GET, POST } from "@/app/api/auth/[...all]/route";

const mockedGuard = vi.mocked(guardAuthRequest);

function request(): Request {
  return new Request("https://esiray.test/api/auth/sign-up/email", { method: "POST" });
}

describe("auth route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedGuard.mockResolvedValue(null);
  });

  it("forwards reads to the Better Auth handler untouched", async () => {
    const incoming = request();

    const response = await GET(incoming as never);

    expect(await response.text()).toBe("get");
    expect(nextJsHandlers.GET).toHaveBeenCalledWith(incoming);
    expect(mockedGuard).not.toHaveBeenCalled();
  });

  it("hands the request to Better Auth when the guard allows it", async () => {
    const incoming = request();

    const response = await POST(incoming);

    expect(mockedGuard).toHaveBeenCalledWith(incoming);
    expect(nextJsHandlers.POST).toHaveBeenCalledWith(incoming);
    expect(await response.text()).toBe("post");
  });

  it("returns the 429 without touching Better Auth when the guard blocks", async () => {
    const blocked = new Response("blocked", { status: 429 });
    mockedGuard.mockResolvedValue(blocked);

    const response = await POST(request());

    expect(response).toBe(blocked);
    expect(nextJsHandlers.POST).not.toHaveBeenCalled();
  });
});

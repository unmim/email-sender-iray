import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

if (typeof WeakRef === "undefined") {
  (globalThis as any).WeakRef = class WeakRef<T extends object> {
    private _target: T;
    constructor(target: T) {
      this._target = target;
    }
    deref(): T | undefined {
      return this._target;
    }
  };
}

const protectedRoutes = ["/dashboard"];
const authRoutes = ["/login", "/signup"];

const sessionCookieNames = new Set([
  "better-auth.session_token",
  "__Secure-better-auth.session_token",
]);

function matchesRoute(path: string, routes: string[]): boolean {
  return routes.some((route) => path === route || path.startsWith(`${route}/`));
}

function hasSessionCookie(cookieHeader: string | null): boolean {
  if (!cookieHeader) return false;

  return cookieHeader.split(";").some((pair) => {
    const separator = pair.indexOf("=");
    if (separator === -1) return false;

    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    return sessionCookieNames.has(name) && value.length > 0;
  });
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const path = request.nextUrl.pathname;
  const sessionPresent = hasSessionCookie(request.headers.get("cookie"));

  const isProtected = matchesRoute(path, protectedRoutes);
  const isAuthRoute = matchesRoute(path, authRoutes);

  if (isProtected && !sessionPresent) {
    const url = new URL("/login", request.url);
    url.searchParams.set("callbackUrl", path);
    return NextResponse.redirect(url);
  }

  if (isAuthRoute && sessionPresent) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};

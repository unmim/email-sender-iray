"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SOURCE_CODE_URL } from "@/lib/site-links";
import { legalItems } from "./nav-config";

export default function Footer() {
  const pathname = usePathname();

  if (pathname.startsWith("/dashboard")) return null;

  return (
    <footer className="border-t border-gray-200 bg-white">
      <div className="mx-auto w-full max-w-7xl px-6 py-8">
        <div className="flex flex-col gap-8 md:flex-row md:justify-between">
          <div className="max-w-sm">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--color-accent)] text-white font-bold text-sm">
                E
              </div>
              <span className="text-sm font-semibold text-gray-900">ESIray</span>
            </div>
            <p className="mt-3 text-sm text-gray-500 leading-relaxed">
              Email infrastructure, AI, and automation. Create, send, and automate emails through
              one dashboard and one API.
            </p>
          </div>

          <nav className="flex flex-wrap gap-x-8 gap-y-3">
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase text-gray-500">Product</p>
              <Link
                href="/pricing"
                prefetch={false}
                className="block text-sm text-gray-500 hover:text-gray-900"
              >
                Pricing
              </Link>
              <Link
                href="/docs"
                prefetch={false}
                className="block text-sm text-gray-500 hover:text-gray-900"
              >
                API Docs
              </Link>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase text-gray-500">Legal</p>
              {legalItems.map(({ href, label }) => (
                <Link
                  key={href}
                  href={href}
                  prefetch={false}
                  className="block text-sm text-gray-500 hover:text-gray-900"
                >
                  {label}
                </Link>
              ))}
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase text-gray-500">Account</p>
              <Link
                href="/login"
                prefetch={false}
                className="block text-sm text-gray-500 hover:text-gray-900"
              >
                Sign in
              </Link>
              <Link
                href="/signup"
                prefetch={false}
                className="block text-sm text-gray-500 hover:text-gray-900"
              >
                Sign up
              </Link>
            </div>
          </nav>
        </div>

        <div className="mt-8 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-amber-800">
            ESIray is in beta — expect rough edges. Found a problem?{" "}
            <Link
              href="/contact"
              prefetch={false}
              className="font-medium underline hover:text-amber-900"
            >
              Report it here
            </Link>
            .
          </p>
        </div>

        <div className="mt-5 border-t border-gray-100 pt-5 flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-gray-500">
            © {new Date().getFullYear()} ESIray — RANAIVOSON Miharintsoa Mikaiah
          </p>
          <div className="flex items-center gap-4">
            <a
              href={SOURCE_CODE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs text-gray-500 hover:text-gray-900"
            >
              Source code
            </a>
            <p className="text-xs text-gray-500">mikaiahranaivoson@gmail.com</p>
          </div>
        </div>
      </div>
    </footer>
  );
}

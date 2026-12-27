"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/SessionProvider";
import { signOut } from "@/lib/auth-client";

interface HeaderProps {
  title: string;
  onMenuClick: () => void;
  navOpen?: boolean;
}

export default function Header({ title, onMenuClick, navOpen = false }: HeaderProps) {
  const { user } = useAuth();
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const initials = user?.name
    ? (user.name as string)
        .split(" ")
        .map((n: string) => n[0])
        .join("")
        .toUpperCase()
        .slice(0, 2)
    : "U";

  // Track if we're hydrated to avoid SSR mismatch
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHydrated(true);
  }, []);

  const displayInitials = hydrated ? initials : "U";

  useEffect(() => {
    if (!menuOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menuOpen]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      setMenuOpen(false);
      router.push("/login");
    } finally {
      setSigningOut(false);
    }
  };

  return (
    <header className="sticky top-0 z-30 flex items-center justify-between border-b border-gray-200 bg-white/80 backdrop-blur-sm px-6 py-3">
      <div className="flex items-center gap-4">
        <button
          aria-label="Toggle navigation"
          aria-expanded={navOpen}
          onClick={onMenuClick}
          className="lg:hidden rounded-lg p-2 text-gray-500 hover:bg-gray-100"
        >
          <i className="fa-solid fa-bars" aria-hidden="true" />
        </button>
        <div className="text-lg font-semibold text-gray-900">{title}</div>
      </div>

      <div className="relative flex items-center gap-3">
        <button
          type="button"
          aria-label="Account menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
          className="h-8 w-8 rounded-full bg-[var(--color-accent)] flex items-center justify-center text-white text-xs font-semibold hover:opacity-90"
        >
          {displayInitials}
        </button>
        {menuOpen && (
          <>
            <button
              type="button"
              aria-label="Close account menu"
              onClick={() => setMenuOpen(false)}
              className="fixed inset-0 z-40 cursor-default"
            />
            <div className="absolute right-0 top-10 z-50 w-56 rounded-lg border border-gray-200 bg-white py-2 shadow-lg">
              <div className="border-b border-gray-100 px-4 py-2">
                <p className="truncate text-sm font-medium text-gray-900">
                  {user?.name || "Signed in"}
                </p>
                {user?.email ? (
                  <p className="truncate text-xs text-gray-500">{user.email}</p>
                ) : null}
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                disabled={signingOut}
                className="flex w-full items-center gap-2 px-4 py-2 text-sm text-red-600 hover:bg-gray-50 disabled:opacity-50"
              >
                <i className="fa-solid fa-arrow-right-from-bracket" aria-hidden="true" />
                {signingOut ? "Signing out…" : "Sign out"}
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
}

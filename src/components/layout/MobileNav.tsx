"use client";

import { useRef } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useDialogBehavior } from "@/hooks/use-dialog-behavior";
import { SOURCE_CODE_URL } from "@/lib/site-links";
import { getActiveNavHref, legalItems, navSections } from "./nav-config";

interface MobileNavProps {
  open: boolean;
  onClose: () => void;
}

function isPathActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function MobileNav({ open, onClose }: MobileNavProps) {
  const pathname = usePathname();
  const drawerRef = useRef<HTMLDivElement>(null);
  const activeHref = getActiveNavHref(pathname);

  useDialogBehavior({
    open,
    onClose,
    containerRef: drawerRef,
    initialFocusSelector: "a[href]",
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 lg:hidden">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Navigation menu"
        tabIndex={-1}
        className="absolute inset-y-0 left-0 flex w-64 flex-col bg-white shadow-xl focus:outline-none"
      >
        <div className="flex items-center justify-between border-b border-gray-200 px-6 py-4">
          <span className="text-sm font-semibold text-gray-900">Menu</span>
          <button
            type="button"
            aria-label="Close menu"
            onClick={onClose}
            className="rounded-lg p-1 text-gray-400 hover:bg-gray-100"
          >
            <i className="fa-solid fa-xmark" aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {navSections.map((section) => (
            <div key={section.label} className="space-y-1">
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                {section.label}
              </p>
              {section.items.map(({ href, icon, label, external }) => {
                const isActive = href === activeHref;

                return (
                  <Link
                    key={href}
                    href={href}
                    prefetch={false}
                    target={external ? "_blank" : undefined}
                    rel={external ? "noreferrer" : undefined}
                    onClick={onClose}
                    aria-current={isActive ? "page" : undefined}
                    className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors
                      ${
                        isActive
                          ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
                          : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                      }`}
                  >
                    <i className={`fa-solid ${icon} w-5 text-center text-sm`} aria-hidden="true" />
                    {label}
                  </Link>
                );
              })}
            </div>
          ))}

          <div className="space-y-1 border-t border-gray-100 pt-4">
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
              Legal
            </p>
            {legalItems.map(({ href, icon, label }) => {
              const isActive = isPathActive(pathname, href);

              return (
                <Link
                  key={href}
                  href={href}
                  prefetch={false}
                  onClick={onClose}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors
                    ${
                      isActive
                        ? "bg-[var(--color-accent)]/10 text-[var(--color-accent)]"
                        : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
                    }`}
                >
                  <i className={`fa-solid ${icon} w-5 text-center text-sm`} aria-hidden="true" />
                  {label}
                </Link>
              );
            })}
            <a
              href={SOURCE_CODE_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onClose}
              className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
            >
              <i className="fa-solid fa-code w-5 text-center text-sm" aria-hidden="true" />
              Source code
            </a>
          </div>
        </nav>
      </div>
    </div>
  );
}

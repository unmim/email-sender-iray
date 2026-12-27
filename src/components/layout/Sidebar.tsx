"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { SOURCE_CODE_URL } from "@/lib/site-links";
import { getActiveNavHref, legalItems, navSections } from "./nav-config";

interface SidebarProps {
  orgName?: string;
}

function isPathActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function Sidebar({ orgName = "ESIray" }: SidebarProps) {
  const pathname = usePathname();
  const activeHref = getActiveNavHref(pathname);

  return (
    <aside className="hidden lg:flex lg:flex-col w-64 border-r border-gray-200 bg-white">
      <div className="flex items-center gap-3 px-6 py-5 border-b border-gray-200">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--color-accent)] text-white font-bold text-sm">
          E
        </div>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900 truncate">{orgName}</p>
          <p className="text-xs text-gray-500">Email, AI &amp; automation</p>
        </div>
      </div>

      <nav aria-label="Primary" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {navSections.map((section) => (
          <div key={section.label} className="space-y-1">
            {section.items.length > 1 && (
              <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                {section.label}
              </p>
            )}
            {section.items.map(({ href, icon, label, external }) => {
              const isActive = href === activeHref;

              return (
                <Link
                  key={href}
                  href={href}
                  prefetch={false}
                  target={external ? "_blank" : undefined}
                  rel={external ? "noreferrer" : undefined}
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
      </nav>

      <div className="border-t border-gray-200 px-3 py-3">
        <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wide text-gray-400">
          Legal
        </p>
        <div className="space-y-1">
          {legalItems.map(({ href, icon, label }) => {
            const isActive = isPathActive(pathname, href);

            return (
              <Link
                key={href}
                href={href}
                prefetch={false}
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
            className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
          >
            <i className="fa-solid fa-code w-5 text-center text-sm" aria-hidden="true" />
            Source code
          </a>
        </div>
      </div>
    </aside>
  );
}

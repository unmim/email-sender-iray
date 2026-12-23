"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { Sidebar, Header, MobileNav } from "@/components/layout";
import { getDashboardTitle } from "@/components/layout/nav-config";
import { SessionProvider } from "@/components/auth/SessionProvider";
import { ToastProvider } from "@/components/ui";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [mobileNavOpen, setMobileNavOpen] = useState<boolean>(false);
  const pathname = usePathname();

  return (
    <SessionProvider>
      <ToastProvider>
        <div className="flex h-screen overflow-hidden bg-gray-50">
          <Sidebar />
          <MobileNav open={mobileNavOpen} onClose={() => setMobileNavOpen(false)} />
          <div className="flex flex-1 flex-col overflow-hidden">
            <Header
              title={getDashboardTitle(pathname)}
              onMenuClick={() => setMobileNavOpen(true)}
              navOpen={mobileNavOpen}
            />
            <main className="flex-1 overflow-y-auto p-6">{children}</main>
          </div>
        </div>
      </ToastProvider>
    </SessionProvider>
  );
}

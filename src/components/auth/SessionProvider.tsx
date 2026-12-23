"use client";

import { createContext, useContext } from "react";
import { useSession } from "@/hooks/use-session";
import type { AuthSessionData, AuthUser } from "@/domain/types";

interface SessionValue {
  session: AuthSessionData | null;
  user: AuthUser | null;
  isPending: boolean;
  isAuthenticated: boolean;
  error: Error | null;
}

const SessionContext = createContext<SessionValue | null>(null);

interface SessionProviderProps {
  children: React.ReactNode;
}

export function SessionProvider({ children }: SessionProviderProps) {
  const session = useSession();
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useAuth(): SessionValue {
  const context = useContext(SessionContext);
  if (!context) {
    throw new Error("useAuth must be used within a SessionProvider");
  }
  return context;
}

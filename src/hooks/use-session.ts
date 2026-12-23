"use client";

import { useSession as useBetterAuthSession } from "@/lib/auth-client";
import type { AuthSession, AuthUser, AuthSessionData } from "@/domain/types";

interface UseSessionReturn {
  session: AuthSessionData | null;
  user: AuthUser | null;
  isPending: boolean;
  isAuthenticated: boolean;
  error: Error | null;
}

export function useSession(): UseSessionReturn {
  const { data, isPending, error } = useBetterAuthSession();

  return {
    session: (data?.session as AuthSessionData) || null,
    user: (data?.user as AuthUser) || null,
    isPending,
    isAuthenticated: !!data?.session,
    error,
  };
}

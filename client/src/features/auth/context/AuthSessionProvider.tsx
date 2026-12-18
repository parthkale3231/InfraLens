import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  advanceSessionEpoch,
  setUnauthorizedHandler,
  type ApiClientError,
} from "@/lib/api/client.ts";
import { clearPrivateQueryCache } from "@/lib/query/queryClient.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import { AuthSessionContext } from "./authSessionContext.ts";

export interface AuthSessionProviderProps {
  children: ReactNode;
}

/**
 * Coordinates global HTTP 401 session invalidation and logout-failure isolation
 * around the single TanStack Query auth source of truth (`["auth", "me"]`).
 */
export function AuthSessionProvider({ children }: AuthSessionProviderProps) {
  const queryClient = useQueryClient();
  const [logoutBlockedError, setLogoutBlockedErrorState] =
    useState<ApiClientError | null>(null);
  const explicitLogoutRef = useRef(false);

  const setLogoutBlockedError = useCallback((error: ApiClientError | null) => {
    setLogoutBlockedErrorState(error);
  }, []);

  const clearLogoutBlockedError = useCallback(() => {
    setLogoutBlockedErrorState(null);
  }, []);

  const isExplicitLogout = useCallback(() => explicitLogoutRef.current, []);

  const markExplicitLogout = useCallback(() => {
    explicitLogoutRef.current = true;
  }, []);

  const clearExplicitLogout = useCallback(() => {
    explicitLogoutRef.current = false;
  }, []);

  useEffect(() => {
    const unregister = setUnauthorizedHandler(() => {
      advanceSessionEpoch();
      explicitLogoutRef.current = false;
      setLogoutBlockedErrorState(null);
      void clearPrivateQueryCache(queryClient);
      queryClient.setQueryData(queryKeys.auth.me(), null);
    });

    return unregister;
  }, [queryClient]);

  const value = useMemo(
    () => ({
      logoutBlockedError,
      setLogoutBlockedError,
      clearLogoutBlockedError,
      isExplicitLogout,
      markExplicitLogout,
      clearExplicitLogout,
    }),
    [
      logoutBlockedError,
      setLogoutBlockedError,
      clearLogoutBlockedError,
      isExplicitLogout,
      markExplicitLogout,
      clearExplicitLogout,
    ],
  );

  return (
    <AuthSessionContext.Provider value={value}>{children}</AuthSessionContext.Provider>
  );
}

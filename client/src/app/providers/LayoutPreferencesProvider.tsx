import { useCallback, useMemo, useState, type ReactNode } from "react";
import {
  readStorageItem,
  removeStorageItem,
  writeStorageItem,
} from "@/lib/utils/storage.ts";
import {
  LayoutPreferencesContext,
  SIDEBAR_STORAGE_KEY,
} from "./layoutPreferencesContext.ts";

function resolveInitialCollapsed(): boolean {
  return readStorageItem(SIDEBAR_STORAGE_KEY) === "true";
}

export interface LayoutPreferencesProviderProps {
  children: ReactNode;
}

export function LayoutPreferencesProvider({ children }: LayoutPreferencesProviderProps) {
  const [sidebarCollapsed, setCollapsedState] = useState<boolean>(
    resolveInitialCollapsed,
  );

  const setSidebarCollapsed = useCallback((collapsed: boolean) => {
    setCollapsedState(collapsed);
    writeStorageItem(SIDEBAR_STORAGE_KEY, String(collapsed));
  }, []);

  const toggleSidebarCollapsed = useCallback(() => {
    setCollapsedState((prev) => {
      const next = !prev;
      writeStorageItem(SIDEBAR_STORAGE_KEY, String(next));
      return next;
    });
  }, []);

  const resetSidebarPreference = useCallback(() => {
    setCollapsedState(false);
    removeStorageItem(SIDEBAR_STORAGE_KEY);
  }, []);

  const value = useMemo(
    () => ({
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebarCollapsed,
      resetSidebarPreference,
    }),
    [
      sidebarCollapsed,
      setSidebarCollapsed,
      toggleSidebarCollapsed,
      resetSidebarPreference,
    ],
  );

  return (
    <LayoutPreferencesContext.Provider value={value}>
      {children}
    </LayoutPreferencesContext.Provider>
  );
}

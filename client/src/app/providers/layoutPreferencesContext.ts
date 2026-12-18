import { createContext } from "react";

export const SIDEBAR_STORAGE_KEY = "infralens.sidebar.collapsed";

export interface LayoutPreferencesContextValue {
  sidebarCollapsed: boolean;
  setSidebarCollapsed: (collapsed: boolean) => void;
  toggleSidebarCollapsed: () => void;
  resetSidebarPreference: () => void;
}

export const LayoutPreferencesContext =
  createContext<LayoutPreferencesContextValue | null>(null);

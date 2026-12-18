import { useContext } from "react";
import {
  LayoutPreferencesContext,
  type LayoutPreferencesContextValue,
} from "@/app/providers/layoutPreferencesContext.ts";

export function useLayoutPreferences(): LayoutPreferencesContextValue {
  const ctx = useContext(LayoutPreferencesContext);
  if (!ctx) {
    throw new Error(
      "useLayoutPreferences must be used within a LayoutPreferencesProvider",
    );
  }

  return ctx;
}

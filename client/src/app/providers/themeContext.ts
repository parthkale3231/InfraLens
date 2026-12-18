import { createContext } from "react";

export type ThemeMode = "dark" | "light";

export interface ThemeContextValue {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
}

export const THEME_STORAGE_KEY = "infralens.theme";

export const ThemeContext = createContext<ThemeContextValue | null>(null);

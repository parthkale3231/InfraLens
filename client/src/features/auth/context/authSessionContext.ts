import { createContext } from "react";
import type { ApiClientError } from "@/lib/api/client.ts";

export interface AuthSessionContextValue {
  logoutBlockedError: ApiClientError | null;
  setLogoutBlockedError: (error: ApiClientError | null) => void;
  clearLogoutBlockedError: () => void;
  isExplicitLogout: () => boolean;
  markExplicitLogout: () => void;
  clearExplicitLogout: () => void;
}

export const AuthSessionContext = createContext<AuthSessionContextValue | null>(null);

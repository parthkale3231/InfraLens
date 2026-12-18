import { useContext } from "react";
import {
  AuthSessionContext,
  type AuthSessionContextValue,
} from "../context/authSessionContext.ts";

export function useAuthSessionControls(): AuthSessionContextValue {
  const ctx = useContext(AuthSessionContext);
  if (!ctx) {
    throw new Error("useAuthSessionControls must be used within AuthSessionProvider.");
  }
  return ctx;
}

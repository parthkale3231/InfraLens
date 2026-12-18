import { useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { useAuthSessionControls } from "../hooks/useAuthSessionControls.ts";
import { useCurrentUser } from "../hooks/useCurrentUser.ts";
import { resolveSafeAuthRedirect } from "../types/auth.ts";

export function GuestRoute() {
  const { data: user, isPending } = useCurrentUser();
  const { clearExplicitLogout } = useAuthSessionControls();
  const location = useLocation();

  useEffect(() => {
    if (!isPending && !user) {
      clearExplicitLogout();
    }
  }, [isPending, user, clearExplicitLogout]);

  if (isPending) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-canvas p-6">
        <LoadingState
          className="w-full max-w-md"
          label="Checking workspace session..."
          rows={2}
        />
      </div>
    );
  }

  if (user) {
    const from = (location.state as { from?: unknown } | null)?.from;
    const destination = resolveSafeAuthRedirect(from);
    return <Navigate to={destination} replace />;
  }

  return <Outlet />;
}

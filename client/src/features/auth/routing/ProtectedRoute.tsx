import { Navigate, Outlet, useLocation } from "react-router-dom";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { useAuthSessionControls } from "../hooks/useAuthSessionControls.ts";
import { useCurrentUser } from "../hooks/useCurrentUser.ts";
import { useLogout } from "../hooks/useLogout.ts";
import { resolveSafeAuthRedirect } from "../types/auth.ts";

export function ProtectedRoute() {
  const { data: user, isPending, isError, refetch } = useCurrentUser();
  const { logoutBlockedError, isExplicitLogout } = useAuthSessionControls();
  const logoutMutation = useLogout();
  const location = useLocation();

  if (logoutBlockedError) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-canvas p-6">
        <ErrorState
          className="w-full max-w-md"
          title="Sign out did not complete"
          description="Could not reach the server to revoke your session. Retry signing out to complete logout cleanly."
          retryLabel={
            logoutMutation.isPending ? "Retrying sign out..." : "Retry sign out"
          }
          onRetry={() => {
            if (!logoutMutation.isPending) {
              logoutMutation.mutate();
            }
          }}
        />
      </div>
    );
  }

  if (isPending) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-canvas p-6">
        <LoadingState
          className="w-full max-w-md"
          label="Verifying workspace session..."
          rows={2}
        />
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-canvas p-6">
        <ErrorState
          className="w-full max-w-md"
          title="Unable to verify session"
          description="The InfraLens server could not be reached to confirm your session. Check your connection and try again."
          retryLabel="Retry verification"
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  if (!user) {
    if (isExplicitLogout()) {
      return <Navigate to={APP_ROUTES.login} replace />;
    }

    const requestedPath = `${location.pathname}${location.search}${location.hash}`;
    const safeFrom = resolveSafeAuthRedirect(requestedPath);

    return <Navigate to={APP_ROUTES.login} state={{ from: safeFrom }} replace />;
  }

  return <Outlet />;
}

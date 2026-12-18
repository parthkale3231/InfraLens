import { Navigate } from "react-router-dom";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { useCurrentUser } from "../hooks/useCurrentUser.ts";

export function RootRedirect() {
  const { data: user, isPending, isError, refetch } = useCurrentUser();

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
          description="The InfraLens server could not be reached. Check your connection and try again."
          retryLabel="Retry connection"
          onRetry={() => void refetch()}
        />
      </div>
    );
  }

  return <Navigate to={user ? APP_ROUTES.overview : APP_ROUTES.login} replace />;
}

import { isRouteErrorResponse, useNavigate, useRouteError } from "react-router-dom";
import { ErrorState } from "@/components/feedback/ErrorState.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";

export function RouteErrorBoundary() {
  const error = useRouteError();
  const navigate = useNavigate();

  const description = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText || "Route error"}`
    : error instanceof Error
      ? error.message
      : "An unexpected rendering error occurred.";

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-6">
      <ErrorState
        className="max-w-lg w-full"
        title="Something went wrong rendering this view"
        description={description}
        retryLabel="Return to Overview"
        onRetry={() => void navigate(APP_ROUTES.overview, { replace: true })}
      />
    </div>
  );
}

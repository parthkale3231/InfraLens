import { ArrowLeft, Compass } from "lucide-react";
import { Link } from "react-router-dom";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { Button } from "@/components/ui/Button.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";

export function NotFoundPage() {
  useDocumentTitle("Page Not Found");

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center px-4 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-border bg-elevated text-primary">
        <Compass aria-hidden="true" className="h-6 w-6" />
      </div>
      <div className="font-mono text-xs font-semibold tracking-wider text-muted uppercase">
        HTTP 404
      </div>
      <h1 className="mt-1.5 text-xl font-semibold tracking-tight text-foreground">
        Console route not found
      </h1>
      <p className="mt-2 max-w-md text-[13px] text-foreground-secondary">
        The requested InfraLens route does not exist or has moved. Return to the
        operations overview to continue.
      </p>
      <div className="mt-6">
        <Button asChild variant="primary" size="md">
          <Link to={APP_ROUTES.overview}>
            <ArrowLeft aria-hidden="true" className="h-4 w-4" />
            Return to Overview
          </Link>
        </Button>
      </div>
    </div>
  );
}

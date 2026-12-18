import { ArrowLeft, Zap } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";

export function SimulationsPage() {
  useDocumentTitle("Simulations");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Failure Simulations"
        description="Run non-destructive failure drills and verify blast-radius recovery."
        actions={<Badge variant="neutral">Resilience</Badge>}
      />

      <EmptyState
        icon={Zap}
        title="Simulation workspace unavailable"
        description="Sign in to trigger controlled resource failure scenarios, inspect affected dependency paths, and run recovery drills."
        action={
          <Button asChild variant="secondary" size="sm">
            <Link to={APP_ROUTES.overview}>
              <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5" />
              Back to Overview
            </Link>
          </Button>
        }
      />
    </div>
  );
}

import { ArrowLeft, Flame } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";

export function IncidentsPage() {
  useDocumentTitle("Incidents");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Incidents"
        description="Coordinate incident investigation, mitigation, timelines, and resolution."
        actions={<Badge variant="neutral">Lifecycle</Badge>}
      />

      <EmptyState
        icon={Flame}
        title="No incidents in workspace"
        description="Incident lifecycle tracking, impact snapshots, and timeline entries will appear here once incident views are connected."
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

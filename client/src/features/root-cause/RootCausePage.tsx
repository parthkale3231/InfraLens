import { ArrowLeft, Radar } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";

export function RootCausePage() {
  useDocumentTitle("RootLens");

  return (
    <div className="space-y-6">
      <PageHeader
        title="RootLens Analysis"
        description="Review ranked dependency evidence and plausible failure candidates."
        actions={<Badge variant="neutral">Diagnostics</Badge>}
      />

      <EmptyState
        icon={Radar}
        title="RootLens workspace ready"
        description="Dependency path tracing and ranked failure candidate reports for your infrastructure will appear here."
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

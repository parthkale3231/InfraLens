import { ArrowLeft, Server } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";

export function ResourcesPage() {
  useDocumentTitle("Resources");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Infrastructure Resources"
        description="Track compute, database, network, and platform services across environments."
        actions={<Badge variant="neutral">Inventory</Badge>}
      />

      <EmptyState
        icon={Server}
        title="No infrastructure resources yet"
        description="Cloud resources registered to your workspace will appear here once inventory management views are connected."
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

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
        title="No resources visible"
        description="Sign in to view registered infrastructure resources, filter by environment, and review estimated monthly costs."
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

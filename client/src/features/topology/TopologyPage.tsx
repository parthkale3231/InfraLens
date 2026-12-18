import { ArrowLeft, Network } from "lucide-react";
import { Link } from "react-router-dom";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { EmptyState } from "@/components/feedback/EmptyState.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";

export function TopologyPage() {
  useDocumentTitle("Topology");

  return (
    <div className="space-y-6">
      <PageHeader
        title="Service Topology"
        description="Inspect directed service dependencies and downstream failure impact paths."
        actions={<Badge variant="neutral">Directed Graph</Badge>}
      />

      <EmptyState
        icon={Network}
        title="No service dependencies mapped"
        description="Upstream and downstream resource relationships for your workspace will appear here once the topology canvas is connected."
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

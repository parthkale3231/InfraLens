import type { ResourceProvider } from "@infralens/shared";
import { Cloud, ServerCog } from "lucide-react";
import { Badge } from "@/components/ui/Badge.tsx";
import { formatProviderLabel } from "@/lib/utils/formatters.ts";

export interface ProviderBadgeProps {
  provider: ResourceProvider;
  className?: string;
}

export function ProviderBadge({ provider, className }: ProviderBadgeProps) {
  const Icon = provider === "ON_PREMISES" ? ServerCog : Cloud;

  return (
    <Badge variant="neutral" className={className}>
      <Icon aria-hidden="true" className="h-3 w-3 shrink-0" />
      <span>{formatProviderLabel(provider)}</span>
    </Badge>
  );
}

import type { ResourceEnvironment } from "@infralens/shared";
import { Badge, type BadgeProps } from "@/components/ui/Badge.tsx";
import { formatEnvironmentLabel } from "@/lib/utils/formatters.ts";

const ENVIRONMENT_VARIANTS: Readonly<
  Record<ResourceEnvironment, NonNullable<BadgeProps["variant"]>>
> = {
  PRODUCTION: "primary",
  STAGING: "intelligence",
  TESTING: "warning",
  DEVELOPMENT: "neutral",
};

export interface EnvironmentBadgeProps {
  environment: ResourceEnvironment;
  className?: string;
}

export function EnvironmentBadge({ environment, className }: EnvironmentBadgeProps) {
  return (
    <Badge variant={ENVIRONMENT_VARIANTS[environment]} className={className}>
      {formatEnvironmentLabel(environment)}
    </Badge>
  );
}

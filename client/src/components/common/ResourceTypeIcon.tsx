import type { ResourceType } from "@infralens/shared";
import {
  Box,
  Boxes,
  Cpu,
  Database,
  Globe,
  HardDrive,
  Layers,
  Network,
  Server,
  Webhook,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { formatResourceTypeLabel } from "@/lib/utils/formatters.ts";
import { cn } from "@/lib/utils/cn.ts";

const RESOURCE_TYPE_ICONS: Readonly<Record<ResourceType, LucideIcon>> = {
  EC2: Cpu,
  RDS: Database,
  S3: HardDrive,
  LAMBDA: Zap,
  EKS: Boxes,
  LOAD_BALANCER: Network,
  VIRTUAL_MACHINE: Cpu,
  DATABASE: Database,
  REDIS: Layers,
  KUBERNETES: Boxes,
  DOCKER_CONTAINER: Box,
  API_SERVICE: Webhook,
  STORAGE: HardDrive,
  NETWORK: Globe,
  OTHER: Server,
};

export interface ResourceTypeIconProps {
  type: ResourceType;
  showLabel?: boolean;
  className?: string;
  iconClassName?: string;
}

export function ResourceTypeIcon({
  type,
  showLabel = false,
  className,
  iconClassName,
}: ResourceTypeIconProps) {
  const Icon = RESOURCE_TYPE_ICONS[type];
  const label = formatResourceTypeLabel(type);

  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <Icon
        aria-hidden="true"
        className={cn("h-3.5 w-3.5 shrink-0 text-foreground-secondary", iconClassName)}
      />
      {showLabel ? (
        <span className="text-[12px] text-foreground-secondary">{label}</span>
      ) : (
        <span className="sr-only">{label}</span>
      )}
    </span>
  );
}

import {
  Activity,
  Cloud,
  DollarSign,
  Flame,
  LayoutGrid,
  Network,
  Radar,
  Server,
  Settings,
  Zap,
  type LucideIcon,
} from "lucide-react";

export interface NavItemConfig {
  id: string;
  label: string;
  path: string;
  icon: LucideIcon;
  description: string;
}

export interface NavGroupConfig {
  id: string;
  label: string;
  items: readonly NavItemConfig[];
}

export const APP_ROUTES = {
  root: "/",
  login: "/login",
  register: "/register",
  overview: "/overview",
  resources: "/resources",
  topology: "/topology",
  incidents: "/incidents",
  rootCause: "/root-cause",
  simulations: "/simulations",
  monitoring: "/monitoring",
  costs: "/costs",
  integrations: "/integrations",
  settings: "/settings",
} as const;

export const NAV_GROUPS: readonly NavGroupConfig[] = [
  {
    id: "workspace",
    label: "WORKSPACE",
    items: [
      {
        id: "overview",
        label: "Overview",
        path: APP_ROUTES.overview,
        icon: LayoutGrid,
        description: "Workspace entry, backend connectivity, and module navigation.",
      },
      {
        id: "resources",
        label: "Resources",
        path: APP_ROUTES.resources,
        icon: Server,
        description: "Cloud infrastructure inventory, filtering, and cost visibility.",
      },
      {
        id: "topology",
        label: "Topology",
        path: APP_ROUTES.topology,
        icon: Network,
        description: "Directed service dependency mapping and blast-radius paths.",
      },
    ],
  },
  {
    id: "operations",
    label: "OPERATIONS",
    items: [
      {
        id: "incidents",
        label: "Incidents",
        path: APP_ROUTES.incidents,
        icon: Flame,
        description: "Incident lifecycle transitions, timelines, and MTTR analytics.",
      },
      {
        id: "root-cause",
        label: "RootLens",
        path: APP_ROUTES.rootCause,
        icon: Radar,
        description: "Deterministic dependency-based root cause candidate analysis.",
      },
      {
        id: "simulations",
        label: "Simulations",
        path: APP_ROUTES.simulations,
        icon: Zap,
        description: "Non-destructive resource failure drills and recovery workflows.",
      },
      {
        id: "monitoring",
        label: "Monitoring",
        path: APP_ROUTES.monitoring,
        icon: Activity,
        description:
          "CloudWatch observed health, telemetry series, and daily S3 storage metrics.",
      },
      {
        id: "costs",
        label: "Cost Analytics",
        path: APP_ROUTES.costs,
        icon: DollarSign,
        description:
          "AWS Cost Explorer expenditure trends, service breakdowns, and budgets.",
      },
    ],
  },
  {
    id: "system",
    label: "SYSTEM",
    items: [
      {
        id: "integrations",
        label: "Cloud Integrations",
        path: APP_ROUTES.integrations,
        icon: Cloud,
        description:
          "Connect read-only AWS accounts, discover resources, and sync state.",
      },
      {
        id: "settings",
        label: "Settings",
        path: APP_ROUTES.settings,
        icon: Settings,
        description: "Console appearance theme and workspace layout preferences.",
      },
    ],
  },
] as const;

export function findRouteMeta(pathname: string): {
  title: string;
  description: string;
} {
  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      if (pathname === item.path || pathname.startsWith(`${item.path}/`)) {
        return {
          title: item.label,
          description: item.description,
        };
      }
    }
  }

  return {
    title: "Not Found",
    description: "Requested console route does not exist.",
  };
}

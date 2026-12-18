import {
  ChevronRight,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useLocation } from "react-router-dom";
import { ThemeToggle } from "@/components/common/ThemeToggle.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { useApiHealthQuery } from "@/hooks/useApiHealthQuery.ts";
import { useLayoutPreferences } from "@/hooks/useLayoutPreferences.ts";
import { findRouteMeta } from "./navigation.ts";

export interface AppHeaderProps {
  mobileMenuOpen: boolean;
  onOpenMobileMenu: () => void;
}

export function AppHeader({ mobileMenuOpen, onOpenMobileMenu }: AppHeaderProps) {
  const { pathname } = useLocation();
  const routeMeta = findRouteMeta(pathname);
  const { sidebarCollapsed, toggleSidebarCollapsed } = useLayoutPreferences();
  const healthQuery = useApiHealthQuery();

  const renderApiStatusBadge = () => {
    if (healthQuery.isPending) {
      return (
        <Badge
          variant="neutral"
          className="whitespace-nowrap"
          data-testid="header-api-status"
        >
          <span>Checking</span>
        </Badge>
      );
    }

    if (healthQuery.isError || !healthQuery.data?.success) {
      return (
        <Tooltip
          content="Backend API is unreachable (independent of cloud infrastructure health)"
          side="bottom"
        >
          <Badge
            variant="danger"
            className="whitespace-nowrap"
            data-testid="header-api-status"
          >
            <WifiOff aria-hidden="true" className="h-3 w-3 shrink-0" />
            <span>API Unavailable</span>
          </Badge>
        </Tooltip>
      );
    }

    return (
      <Tooltip
        content="Backend API service is reachable (independent of cloud infrastructure health)"
        side="bottom"
      >
        <Badge
          variant="success"
          className="whitespace-nowrap"
          data-testid="header-api-status"
        >
          <Wifi aria-hidden="true" className="h-3 w-3 shrink-0" />
          <span>API Online</span>
        </Badge>
      </Tooltip>
    );
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-2 border-b border-border-subtle bg-sidebar/95 px-3 backdrop-blur-sm sm:gap-3 sm:px-6">
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
        <IconButton
          variant="outline"
          size="md"
          className="shrink-0 md:hidden"
          aria-label="Open navigation menu"
          aria-expanded={mobileMenuOpen}
          onClick={onOpenMobileMenu}
          data-testid="mobile-nav-trigger"
        >
          <Menu aria-hidden="true" className="h-4 w-4" />
        </IconButton>

        <Tooltip
          content={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          side="bottom"
        >
          <IconButton
            variant="ghost"
            size="sm"
            className="hidden shrink-0 md:inline-flex"
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-expanded={!sidebarCollapsed}
            onClick={toggleSidebarCollapsed}
            data-testid="header-sidebar-toggle"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen aria-hidden="true" className="h-4 w-4" />
            ) : (
              <PanelLeftClose aria-hidden="true" className="h-4 w-4" />
            )}
          </IconButton>
        </Tooltip>

        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 items-center gap-1.5 text-[13px]"
        >
          <span className="hidden shrink-0 font-medium text-foreground-secondary sm:inline">
            InfraLens
          </span>
          <ChevronRight
            aria-hidden="true"
            className="hidden h-3.5 w-3.5 shrink-0 text-muted sm:inline"
          />
          <span className="truncate font-semibold text-foreground">
            {routeMeta.title}
          </span>
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
        {renderApiStatusBadge()}
        <ThemeToggle />
        {/* Reserved slot for authenticated user controls */}
        <div id="header-auth-slot" className="hidden" aria-hidden="true" />
      </div>
    </header>
  );
}

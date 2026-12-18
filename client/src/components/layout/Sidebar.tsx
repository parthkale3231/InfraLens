import { NavLink, useMatch } from "react-router-dom";
import { InfraLensLogo } from "@/components/common/InfraLensLogo.tsx";
import { Tooltip } from "@/components/ui/Tooltip.tsx";
import { useLayoutPreferences } from "@/hooks/useLayoutPreferences.ts";
import { cn } from "@/lib/utils/cn.ts";
import { APP_ROUTES, NAV_GROUPS, type NavItemConfig } from "./navigation.ts";

interface SidebarNavItemProps {
  item: NavItemConfig;
  collapsed: boolean;
}

function SidebarNavItem({ item, collapsed }: SidebarNavItemProps) {
  const isActive = Boolean(useMatch({ path: item.path, end: false }));
  const Icon = item.icon;

  return (
    <li>
      <Tooltip content={item.label} side="right" disabled={!collapsed}>
        <NavLink
          to={item.path}
          aria-label={collapsed ? item.label : undefined}
          className={cn(
            "group flex items-center gap-3 rounded-lg border px-2.5 py-2 text-[13px] font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
            collapsed && "justify-center px-0",
            isActive
              ? "border-primary/35 bg-primary-soft text-primary"
              : "border-transparent text-foreground-secondary hover:bg-elevated hover:text-foreground",
          )}
        >
          <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </NavLink>
      </Tooltip>
    </li>
  );
}

export function Sidebar() {
  const { sidebarCollapsed } = useLayoutPreferences();

  return (
    <aside
      aria-label="Primary workspace navigation"
      data-collapsed={sidebarCollapsed}
      className={cn(
        "hidden md:flex md:flex-col md:sticky md:top-0 md:h-screen shrink-0 border-r border-border-subtle bg-sidebar transition-[width] duration-200 ease-out",
        sidebarCollapsed ? "w-[72px]" : "w-[252px]",
      )}
    >
      <div
        className={cn(
          "flex h-16 shrink-0 items-center border-b border-border-subtle",
          sidebarCollapsed ? "justify-center px-2" : "justify-start px-4",
        )}
      >
        <NavLink
          to={APP_ROUTES.overview}
          aria-label="InfraLens Overview"
          className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <InfraLensLogo collapsed={sidebarCollapsed} />
        </NavLink>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.id}>
            {!sidebarCollapsed ? (
              <div className="mb-2 px-2.5 text-[11px] font-semibold tracking-wider text-muted uppercase">
                {group.label}
              </div>
            ) : (
              <div
                className="mx-auto mb-2 h-px w-7 bg-border-subtle"
                aria-hidden="true"
              />
            )}

            <ul className="space-y-1">
              {group.items.map((item) => (
                <SidebarNavItem key={item.id} item={item} collapsed={sidebarCollapsed} />
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}

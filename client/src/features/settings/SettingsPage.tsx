import { LogOut, Monitor, Moon, PanelLeft, RotateCcw, Sun, User } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader.tsx";
import { Badge } from "@/components/ui/Badge.tsx";
import { Button } from "@/components/ui/Button.tsx";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/Card.tsx";
import { Separator } from "@/components/ui/Separator.tsx";
import { useCurrentUser } from "@/features/auth/hooks/useCurrentUser.ts";
import { useLogout } from "@/features/auth/hooks/useLogout.ts";
import { getUserInitials } from "@/features/auth/types/auth.ts";
import { useDocumentTitle } from "@/hooks/useDocumentTitle.ts";
import { useLayoutPreferences } from "@/hooks/useLayoutPreferences.ts";
import { useTheme } from "@/hooks/useTheme.ts";
import { cn } from "@/lib/utils/cn.ts";
import { formatDateTime, formatExactTimestampTooltip } from "@/lib/utils/dateTime.ts";

export function SettingsPage() {
  useDocumentTitle("Settings");
  const { theme, setTheme } = useTheme();
  const { sidebarCollapsed, setSidebarCollapsed, resetSidebarPreference } =
    useLayoutPreferences();
  const { data: user } = useCurrentUser();
  const logoutMutation = useLogout();

  const handleResetSidebar = () => {
    resetSidebarPreference();
    toast.success("Sidebar preference reset to default expanded width.");
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Console Settings"
        description="View your active workspace account and configure console appearance and layout preferences."
      />

      {user && (
        <Card data-testid="settings-account-card">
          <CardHeader className="pb-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div
                  aria-hidden="true"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-primary/30 bg-primary-soft font-mono text-sm font-semibold text-primary"
                >
                  {getUserInitials(user.name)}
                </div>
                <div className="min-w-0">
                  <CardTitle className="truncate">{user.name}</CardTitle>
                  <CardDescription className="truncate">{user.email}</CardDescription>
                </div>
              </div>
              <Badge variant="success">Active Session</Badge>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 border-t border-border-subtle pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 text-[12px] text-foreground-secondary">
              <User aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span>Account created:</span>
              <span
                className="font-medium text-foreground"
                title={formatExactTimestampTooltip(user.createdAt)}
              >
                {formatDateTime(user.createdAt)}
              </span>
            </div>
            <Button
              variant="destructive"
              size="sm"
              loading={logoutMutation.isPending}
              onClick={() => logoutMutation.mutate()}
              data-testid="settings-logout-button"
            >
              <LogOut aria-hidden="true" className="h-3.5 w-3.5" />
              {logoutMutation.isPending ? "Signing out..." : "Sign out"}
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Appearance Theme</CardTitle>
              <Badge variant="primary" className="font-mono uppercase">
                {theme}
              </Badge>
            </div>
            <CardDescription>
              Dark theme is configured as the first-visit default for operations
              environments.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div
              role="radiogroup"
              aria-label="Select color theme"
              className="grid gap-3 sm:grid-cols-2"
            >
              <button
                type="button"
                role="radio"
                aria-checked={theme === "dark"}
                onClick={() => setTheme("dark")}
                data-testid="settings-theme-dark"
                className={cn(
                  "flex items-center gap-3 rounded-lg border p-3.5 text-left transition-colors cursor-pointer",
                  theme === "dark"
                    ? "border-primary bg-primary-soft text-foreground"
                    : "border-border bg-elevated/60 text-foreground-secondary hover:border-border-strong hover:text-foreground",
                )}
              >
                <Moon aria-hidden="true" className="h-4 w-4 shrink-0 text-intelligence" />
                <div>
                  <div className="text-[13px] font-semibold">Dark</div>
                  <div className="text-[11px] text-foreground-secondary">
                    Default operations surface
                  </div>
                </div>
              </button>

              <button
                type="button"
                role="radio"
                aria-checked={theme === "light"}
                onClick={() => setTheme("light")}
                data-testid="settings-theme-light"
                className={cn(
                  "flex items-center gap-3 rounded-lg border p-3.5 text-left transition-colors cursor-pointer",
                  theme === "light"
                    ? "border-primary bg-primary-soft text-foreground"
                    : "border-border bg-elevated/60 text-foreground-secondary hover:border-border-strong hover:text-foreground",
                )}
              >
                <Sun aria-hidden="true" className="h-4 w-4 shrink-0 text-warning" />
                <div>
                  <div className="text-[13px] font-semibold">Light</div>
                  <div className="text-[11px] text-foreground-secondary">
                    High-ambient daytime palette
                  </div>
                </div>
              </button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Desktop Navigation</CardTitle>
              <Badge variant="neutral" className="font-mono">
                {sidebarCollapsed ? "Collapsed" : "Expanded"}
              </Badge>
            </div>
            <CardDescription>
              Configure the persistent left navigation rail width on desktop screens.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle bg-elevated/50 px-3.5 py-2.5">
              <div className="flex items-center gap-2.5">
                <PanelLeft
                  aria-hidden="true"
                  className="h-4 w-4 text-foreground-secondary"
                />
                <span className="text-[13px] font-medium text-foreground">
                  Compact Icon Rail
                </span>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
                data-testid="settings-sidebar-toggle"
              >
                {sidebarCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
              </Button>
            </div>

            <Separator />

            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[12px] text-foreground-secondary">
                <Monitor aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                <span>Restore expanded 252px desktop sidebar preference</span>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleResetSidebar}
                data-testid="settings-reset-sidebar"
              >
                <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                Reset
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, LogOut, Settings } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { useCurrentUser } from "../hooks/useCurrentUser.ts";
import { useLogout } from "../hooks/useLogout.ts";
import { getUserInitials } from "../types/auth.ts";

export function AccountMenu() {
  const { data: user } = useCurrentUser();
  const logoutMutation = useLogout();
  const navigate = useNavigate();

  if (!user) {
    return null;
  }

  const initials = getUserInitials(user.name);

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          aria-label={`Account menu for ${user.name}`}
          data-testid="account-menu-trigger"
          className="inline-flex h-9 max-w-[200px] items-center gap-2 rounded-lg border border-border bg-surface px-2 py-1 text-[13px] font-medium text-foreground transition-colors hover:bg-elevated hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-pointer"
        >
          <span
            aria-hidden="true"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-primary-soft font-mono text-[11px] font-semibold text-primary"
          >
            {initials}
          </span>
          <span className="hidden truncate sm:inline">{user.name}</span>
          <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted" />
        </button>
      </DropdownMenu.Trigger>

      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align="end"
          sideOffset={8}
          className="z-50 w-64 rounded-xl border border-border bg-surface p-1.5 text-foreground shadow-lg"
        >
          <DropdownMenu.Label className="px-2.5 py-2">
            <div className="truncate text-[13px] font-semibold text-foreground">
              {user.name}
            </div>
            <div className="truncate text-[12px] text-foreground-secondary">
              {user.email}
            </div>
          </DropdownMenu.Label>

          <DropdownMenu.Separator className="my-1 h-px bg-border-subtle" />

          <DropdownMenu.Item
            onSelect={() => void navigate(APP_ROUTES.settings)}
            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-foreground-secondary outline-none transition-colors hover:bg-elevated hover:text-foreground focus:bg-elevated focus:text-foreground"
          >
            <Settings aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span>Settings</span>
          </DropdownMenu.Item>

          <DropdownMenu.Item
            disabled={logoutMutation.isPending}
            onSelect={() => logoutMutation.mutate()}
            data-testid="account-menu-logout"
            className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] text-danger outline-none transition-colors hover:bg-danger-soft focus:bg-danger-soft data-[disabled]:pointer-events-none data-[disabled]:opacity-50"
          >
            <LogOut aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span>{logoutMutation.isPending ? "Signing out..." : "Sign out"}</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

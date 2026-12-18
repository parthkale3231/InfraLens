import * as Dialog from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useEffect } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { InfraLensLogo } from "@/components/common/InfraLensLogo.tsx";
import { IconButton } from "@/components/ui/IconButton.tsx";
import { cn } from "@/lib/utils/cn.ts";
import { APP_ROUTES, NAV_GROUPS } from "./navigation.ts";

export interface MobileNavDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function MobileNavDrawer({ open, onOpenChange }: MobileNavDrawerProps) {
  const { pathname } = useLocation();

  useEffect(() => {
    onOpenChange(false);
  }, [pathname, onOpenChange]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[2px] md:hidden" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-y-0 left-0 z-50 flex w-[272px] max-w-[85vw] flex-col border-r border-border bg-sidebar shadow-2xl focus:outline-none md:hidden"
        >
          <div className="flex h-16 items-center justify-between border-b border-border-subtle px-4">
            <NavLink
              to={APP_ROUTES.overview}
              onClick={() => onOpenChange(false)}
              className="rounded-lg"
            >
              <InfraLensLogo />
            </NavLink>
            <Dialog.Title className="sr-only">Workspace navigation</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton
                size="sm"
                variant="ghost"
                aria-label="Close navigation menu"
                data-testid="mobile-nav-close"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </IconButton>
            </Dialog.Close>
          </div>

          <nav
            aria-label="Mobile workspace navigation"
            className="flex-1 overflow-y-auto px-3 py-4 space-y-5"
          >
            {NAV_GROUPS.map((group) => (
              <div key={group.id}>
                <div className="mb-1.5 px-2.5 text-[10px] font-semibold tracking-wider text-muted uppercase">
                  {group.label}
                </div>
                <ul className="space-y-1">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    return (
                      <li key={item.id}>
                        <NavLink
                          to={item.path}
                          onClick={() => onOpenChange(false)}
                          className={({ isActive }) =>
                            cn(
                              "flex items-center gap-3 rounded-lg border px-3 py-2 text-[13px] font-medium transition-colors duration-150",
                              isActive
                                ? "border-primary/30 bg-primary-soft text-primary"
                                : "border-transparent text-foreground-secondary hover:bg-elevated hover:text-foreground",
                            )
                          }
                        >
                          <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                          <span>{item.label}</span>
                        </NavLink>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

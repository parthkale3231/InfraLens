import { useCallback, useState } from "react";
import { Outlet } from "react-router-dom";
import { ActiveSimulationBanner } from "@/features/simulations/components/ActiveSimulationBanner.tsx";
import { AppHeader } from "./AppHeader.tsx";
import { MobileNavDrawer } from "./MobileNavDrawer.tsx";
import { Sidebar } from "./Sidebar.tsx";

export function AppShell() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleOpenMobileMenu = useCallback(() => {
    setMobileMenuOpen(true);
  }, []);

  return (
    <div className="flex min-h-screen w-full bg-canvas text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-50 focus:rounded-lg focus:border focus:border-primary focus:bg-surface focus:px-3.5 focus:py-2 focus:text-xs focus:font-semibold focus:text-foreground focus:shadow-lg"
      >
        Skip to main content
      </a>

      <Sidebar />
      <MobileNavDrawer open={mobileMenuOpen} onOpenChange={setMobileMenuOpen} />

      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader
          mobileMenuOpen={mobileMenuOpen}
          onOpenMobileMenu={handleOpenMobileMenu}
        />

        <ActiveSimulationBanner />

        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 overflow-x-hidden px-4 py-6 focus:outline-none sm:px-6 lg:px-8"
        >
          <div className="mx-auto w-full max-w-6xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}

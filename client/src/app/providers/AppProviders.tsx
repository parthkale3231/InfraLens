import type { QueryClient } from "@tanstack/react-query";
import { QueryClientProvider } from "@tanstack/react-query";
import { TooltipProvider } from "@radix-ui/react-tooltip";
import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { Toaster } from "sonner";
import { AuthSessionProvider } from "@/features/auth/context/AuthSessionProvider.tsx";
import { useTheme } from "@/hooks/useTheme.ts";
import { appQueryClient } from "@/lib/query/queryClient.ts";
import { ThemeProvider } from "./ThemeProvider.tsx";
import { LayoutPreferencesProvider } from "./LayoutPreferencesProvider.tsx";

function ThemedToaster() {
  const { theme } = useTheme();
  return (
    <Toaster
      theme={theme}
      position="bottom-right"
      visibleToasts={2}
      duration={2600}
      richColors
      closeButton
    />
  );
}

export interface AppProvidersProps {
  children: ReactNode;
  queryClient?: QueryClient;
}

export function AppProviders({ children, queryClient }: AppProvidersProps) {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <LayoutPreferencesProvider>
          <QueryClientProvider client={queryClient ?? appQueryClient}>
            <AuthSessionProvider>
              <TooltipProvider delayDuration={200}>
                {children}
                <ThemedToaster />
              </TooltipProvider>
            </AuthSessionProvider>
          </QueryClientProvider>
        </LayoutPreferencesProvider>
      </ThemeProvider>
    </MotionConfig>
  );
}

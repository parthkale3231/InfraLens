import { Suspense, type ReactNode } from "react";
import { type RouteObject } from "react-router-dom";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { AppShell } from "@/components/layout/AppShell.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { GuestRoute } from "@/features/auth/routing/GuestRoute.tsx";
import { ProtectedRoute } from "@/features/auth/routing/ProtectedRoute.tsx";
import { RootRedirect } from "@/features/auth/routing/RootRedirect.tsx";
import { RouteErrorBoundary } from "@/features/errors/RouteErrorBoundary.tsx";
import {
  CloudIntegrationsPage,
  CostAnalyticsPage,
  IncidentDetailPage,
  IncidentsPage,
  LoginPage,
  MonitoringPage,
  NotFoundPage,
  OverviewPage,
  RegisterPage,
  ResourceDetailPage,
  ResourcesPage,
  RootCausePage,
  SettingsPage,
  SimulationDetailPage,
  SimulationsPage,
  TopologyPage,
} from "./lazyPages.tsx";

function withRouteSuspense(element: ReactNode, label: string): ReactNode {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[40vh] items-center justify-center p-6">
          <LoadingState className="w-full max-w-md" label={label} rows={3} />
        </div>
      }
    >
      {element}
    </Suspense>
  );
}

export const appRoutes: RouteObject[] = [
  {
    path: APP_ROUTES.root,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        index: true,
        element: <RootRedirect />,
      },
      {
        element: <GuestRoute />,
        children: [
          {
            path: "login",
            element: withRouteSuspense(<LoginPage />, "Loading sign in..."),
          },
          {
            path: "register",
            element: withRouteSuspense(<RegisterPage />, "Loading registration..."),
          },
        ],
      },
      {
        element: <ProtectedRoute />,
        children: [
          {
            element: <AppShell />,
            children: [
              {
                path: "overview",
                element: withRouteSuspense(<OverviewPage />, "Loading overview..."),
              },
              {
                path: "resources",
                element: withRouteSuspense(<ResourcesPage />, "Loading resources..."),
              },
              {
                path: "resources/:id",
                element: withRouteSuspense(
                  <ResourceDetailPage />,
                  "Loading resource detail...",
                ),
              },
              {
                path: "topology",
                element: withRouteSuspense(<TopologyPage />, "Loading topology..."),
              },
              {
                path: "incidents",
                element: withRouteSuspense(<IncidentsPage />, "Loading incidents..."),
              },
              {
                path: "incidents/:id",
                element: withRouteSuspense(
                  <IncidentDetailPage />,
                  "Loading incident detail...",
                ),
              },
              {
                path: "root-cause",
                element: withRouteSuspense(<RootCausePage />, "Loading RootLens..."),
              },
              {
                path: "simulations",
                element: withRouteSuspense(<SimulationsPage />, "Loading simulations..."),
              },
              {
                path: "simulations/:id",
                element: withRouteSuspense(
                  <SimulationDetailPage />,
                  "Loading simulation detail...",
                ),
              },
              {
                path: "integrations",
                element: withRouteSuspense(
                  <CloudIntegrationsPage />,
                  "Loading cloud integrations...",
                ),
              },
              {
                path: "costs",
                element: withRouteSuspense(
                  <CostAnalyticsPage />,
                  "Loading AWS cost analytics...",
                ),
              },
              {
                path: "monitoring",
                element: withRouteSuspense(
                  <MonitoringPage />,
                  "Loading CloudWatch monitoring...",
                ),
              },
              {
                path: "settings",
                element: withRouteSuspense(<SettingsPage />, "Loading settings..."),
              },
            ],
          },
        ],
      },
      {
        path: "*",
        element: withRouteSuspense(<NotFoundPage />, "Loading view..."),
      },
    ],
  },
];

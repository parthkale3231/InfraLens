import { Suspense, type ReactNode } from "react";
import { Navigate, type RouteObject } from "react-router-dom";
import { LoadingState } from "@/components/feedback/LoadingState.tsx";
import { AppShell } from "@/components/layout/AppShell.tsx";
import { APP_ROUTES } from "@/components/layout/navigation.ts";
import { RouteErrorBoundary } from "@/features/errors/RouteErrorBoundary.tsx";
import {
  IncidentsPage,
  NotFoundPage,
  OverviewPage,
  ResourcesPage,
  RootCausePage,
  SettingsPage,
  SimulationsPage,
  TopologyPage,
} from "./lazyPages.tsx";

function withRouteSuspense(element: ReactNode, label: string): ReactNode {
  return (
    <Suspense fallback={<LoadingState label={label} rows={4} />}>{element}</Suspense>
  );
}

export const appRoutes: RouteObject[] = [
  {
    path: APP_ROUTES.root,
    element: <AppShell />,
    errorElement: <RouteErrorBoundary />,
    children: [
      {
        index: true,
        element: <Navigate to={APP_ROUTES.overview} replace />,
      },
      {
        path: "overview",
        element: withRouteSuspense(<OverviewPage />, "Loading overview..."),
      },
      {
        path: "resources",
        element: withRouteSuspense(<ResourcesPage />, "Loading resources..."),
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
        path: "root-cause",
        element: withRouteSuspense(<RootCausePage />, "Loading RootLens..."),
      },
      {
        path: "simulations",
        element: withRouteSuspense(<SimulationsPage />, "Loading simulations..."),
      },
      {
        path: "settings",
        element: withRouteSuspense(<SettingsPage />, "Loading settings..."),
      },
      {
        path: "*",
        element: withRouteSuspense(<NotFoundPage />, "Loading view..."),
      },
    ],
  },
];

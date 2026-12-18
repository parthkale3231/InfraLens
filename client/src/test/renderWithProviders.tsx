import { render, type RenderResult } from "@testing-library/react";
import { RouterProvider, createMemoryRouter, type RouteObject } from "react-router-dom";
import { AppProviders } from "@/app/providers/AppProviders.tsx";
import { appRoutes } from "@/app/router/routes.tsx";
import { createAppQueryClient } from "@/lib/query/queryClient.ts";

export interface RenderAppOptions {
  initialEntries?: string[];
  routes?: RouteObject[];
}

export function renderApp(options: RenderAppOptions = {}): RenderResult {
  const { initialEntries = ["/overview"], routes = appRoutes } = options;
  const queryClient = createAppQueryClient();
  queryClient.setDefaultOptions({
    queries: {
      ...queryClient.getDefaultOptions().queries,
      retryDelay: 0,
    },
  });
  const router = createMemoryRouter(routes, { initialEntries });

  return render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
}

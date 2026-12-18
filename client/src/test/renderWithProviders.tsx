import { type QueryClient } from "@tanstack/react-query";
import { render, type RenderResult } from "@testing-library/react";
import { RouterProvider, createMemoryRouter, type RouteObject } from "react-router-dom";
import { AppProviders } from "@/app/providers/AppProviders.tsx";
import { appRoutes } from "@/app/router/routes.tsx";
import type { AuthenticatedUser } from "@/features/auth/types/auth.ts";
import { createAppQueryClient } from "@/lib/query/queryClient.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";

export const TEST_AUTH_USER: AuthenticatedUser = {
  id: "65f1a2b3c4d5e6f7a8b9c0d1",
  name: "Parth Kale",
  email: "parth@example.com",
  createdAt: "2026-12-17T12:00:00.000Z",
};

export interface RenderAppOptions {
  initialEntries?: string[];
  routes?: RouteObject[];
  queryClient?: QueryClient;
  /** Seeds `["auth", "me"]` cache directly when specified; omit to run live `/auth/me`. */
  seedUser?: AuthenticatedUser | null;
}

export function createTestQueryClient(): QueryClient {
  const queryClient = createAppQueryClient();
  queryClient.setDefaultOptions({
    queries: {
      ...queryClient.getDefaultOptions().queries,
      retryDelay: 0,
    },
  });
  return queryClient;
}

export function renderApp(options: RenderAppOptions = {}): RenderResult & {
  queryClient: QueryClient;
} {
  const {
    initialEntries = ["/overview"],
    routes = appRoutes,
    queryClient = createTestQueryClient(),
    seedUser,
  } = options;

  if (seedUser !== undefined) {
    queryClient.setQueryData(queryKeys.auth.me(), seedUser);
  }

  const router = createMemoryRouter(routes, { initialEntries });

  const result = render(
    <AppProviders queryClient={queryClient}>
      <RouterProvider router={router} />
    </AppProviders>,
  );

  return {
    ...result,
    queryClient,
  };
}

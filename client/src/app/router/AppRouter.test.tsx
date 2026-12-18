import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appRoutes } from "@/app/router/routes.tsx";
import { AppShell } from "@/components/layout/AppShell.tsx";
import { RouteErrorBoundary } from "@/features/errors/RouteErrorBoundary.tsx";
import { renderApp, TEST_AUTH_USER } from "@/test/renderWithProviders.tsx";

function ThrowingRoute(): null {
  throw new Error("Simulated view failure");
}

function mockHealthyBackend(uptime = 3665): ReturnType<typeof vi.fn<typeof fetch>> {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
    const url = typeof input === "string" ? input : input.toString();
    if (url.endsWith("/auth/me")) {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            success: true,
            message: "Current user retrieved",
            data: { user: TEST_AUTH_USER },
            timestamp: "2026-01-01T00:00:00.000Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }

    return Promise.resolve(
      new Response(
        JSON.stringify({
          success: true,
          message: "InfraLens API is running",
          environment: "development",
          timestamp: "2026-01-01T00:00:00.000Z",
          uptime,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("AppRouter routing, fallbacks, and error boundaries", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("redirects root path '/' to Overview, shows compact API status, expandable technical details, and supports refresh", async () => {
    const fetchMock = mockHealthyBackend(3665);
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/"] });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Operations Overview" }),
      ).toBeInTheDocument();
    });

    await waitFor(() => {
      expect(screen.getByText("Available")).toBeInTheDocument();
    });
    expect(screen.getByText("1h 1m 5s")).toBeInTheDocument();
    expect(screen.queryByText("2026-01-01T00:00:00.000Z")).not.toBeInTheDocument();
    expect(document.title).toContain("Overview");

    await user.click(screen.getByTestId("toggle-technical-details"));
    expect(screen.getByText("development")).toBeInTheDocument();
    expect(screen.getByText("2026-01-01T00:00:00.000Z")).toBeInTheDocument();

    const callsBeforeRefresh = fetchMock.mock.calls.length;
    await user.click(screen.getByTestId("refresh-health-button"));
    await waitFor(() => {
      expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBeforeRefresh);
    });
  });

  it("renders unknown routes with NotFoundPage recovery link", async () => {
    mockHealthyBackend();

    renderApp({ initialEntries: ["/non-existent-module"] });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Console route not found" }),
      ).toBeInTheDocument();
    });

    expect(screen.getByRole("link", { name: /Return to Overview/i })).toHaveAttribute(
      "href",
      "/overview",
    );
  });

  it("renders RouteErrorBoundary fallback when a child route throws", async () => {
    mockHealthyBackend();

    renderApp({
      routes: [
        {
          path: "/",
          element: <AppShell />,
          errorElement: <RouteErrorBoundary />,
          children: [
            {
              path: "broken",
              element: <ThrowingRoute />,
            },
          ],
        },
      ],
      initialEntries: ["/broken"],
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", {
          name: "Something went wrong rendering this view",
        }),
      ).toBeInTheDocument();
      expect(screen.getByText("Simulated view failure")).toBeInTheDocument();
    });
  });

  it("loads domain route shells with user-facing empty states cleanly", async () => {
    mockHealthyBackend();

    const rootCauseView = renderApp({
      routes: appRoutes,
      initialEntries: ["/root-cause"],
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "RootLens Analysis" }),
      ).toBeInTheDocument();
    });
    rootCauseView.unmount();

    renderApp({ routes: appRoutes, initialEntries: ["/resources"] });
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Infrastructure Resources" }),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByRole("heading", { name: "No infrastructure resources yet" }),
    ).toBeInTheDocument();
  });
});

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIDEBAR_STORAGE_KEY } from "@/app/providers/layoutPreferencesContext.ts";
import { THEME_STORAGE_KEY } from "@/app/providers/themeContext.ts";
import { renderApp, TEST_AUTH_USER } from "@/test/renderWithProviders.tsx";

function mockWorkspaceFetch({ healthOk = true }: { healthOk?: boolean } = {}): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>().mockImplementation((input) => {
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

      if (!healthOk) {
        return Promise.reject(new TypeError("Failed to fetch"));
      }

      return Promise.resolve(
        new Response(
          JSON.stringify({
            success: true,
            message: "InfraLens API is running",
            environment: "development",
            timestamp: "2026-01-01T00:00:00.000Z",
            uptime: 95,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      );
    }),
  );
}

describe("AppShell layout, theme persistence, and API connectivity indicator", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("applies dark theme by default and persists theme toggle changes", async () => {
    mockWorkspaceFetch();
    const user = userEvent.setup();

    const firstMount = renderApp({ initialEntries: ["/overview"] });
    await waitFor(() => {
      expect(document.documentElement).toHaveClass("dark");
      expect(document.documentElement.dataset.theme).toBe("dark");
    });

    const toggleButton = await screen.findByTestId("theme-toggle");
    expect(toggleButton).toHaveAttribute("aria-pressed", "true");
    await user.click(toggleButton);

    await waitFor(() => {
      expect(document.documentElement).toHaveClass("light");
      expect(document.documentElement.dataset.theme).toBe("light");
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
    });

    firstMount.unmount();

    renderApp({ initialEntries: ["/overview"] });
    await waitFor(() => {
      expect(document.documentElement).toHaveClass("light");
      expect(screen.getByTestId("theme-toggle")).toHaveAttribute("aria-pressed", "false");
    });
  });

  it("exposes a single desktop sidebar toggle and persists collapse state across reloads", async () => {
    mockWorkspaceFetch();
    const user = userEvent.setup();

    const firstMount = renderApp({ initialEntries: ["/overview"] });
    const sidebar = await screen.findByRole("complementary", {
      name: "Primary workspace navigation",
    });

    const toggles = screen.getAllByRole("button", {
      name: /Collapse sidebar|Expand sidebar/i,
    });
    expect(toggles).toHaveLength(1);
    expect(toggles[0]).toHaveAttribute("data-testid", "header-sidebar-toggle");

    expect(sidebar).toHaveAttribute("data-collapsed", "false");
    await user.click(toggles[0]!);

    expect(sidebar).toHaveAttribute("data-collapsed", "true");
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("true");
    expect(
      screen.getAllByRole("button", { name: /Collapse sidebar|Expand sidebar/i }),
    ).toHaveLength(1);

    firstMount.unmount();

    renderApp({ initialEntries: ["/overview"] });
    const reloadedSidebar = await screen.findByRole("complementary", {
      name: "Primary workspace navigation",
    });
    expect(reloadedSidebar).toHaveAttribute("data-collapsed", "true");

    await user.click(screen.getByTestId("header-sidebar-toggle"));
    expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBe("false");
  });

  it("opens mobile navigation drawer, closes on Escape, and closes on route navigation", async () => {
    mockWorkspaceFetch();
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/overview"] });

    await user.click(await screen.findByTestId("mobile-nav-trigger"));
    const drawerNav = await screen.findByRole("navigation", {
      name: "Mobile workspace navigation",
    });
    expect(drawerNav).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => {
      expect(
        screen.queryByRole("navigation", { name: "Mobile workspace navigation" }),
      ).not.toBeInTheDocument();
    });

    await user.click(screen.getByTestId("mobile-nav-trigger"));
    const reopenedNav = await screen.findByRole("navigation", {
      name: "Mobile workspace navigation",
    });
    await user.click(within(reopenedNav).getByRole("link", { name: "Resources" }));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Infrastructure Resources" }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole("navigation", { name: "Mobile workspace navigation" }),
      ).not.toBeInTheDocument();
    });
  });

  it("marks the active navigation item cleanly across route transitions", async () => {
    mockWorkspaceFetch();
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/overview"] });

    const sidebar = await screen.findByRole("complementary", {
      name: "Primary workspace navigation",
    });

    const overviewLink = within(sidebar).getByRole("link", { name: "Overview" });
    expect(overviewLink).toHaveAttribute("aria-current", "page");

    const settingsLink = within(sidebar).getByRole("link", { name: "Settings" });
    await user.click(settingsLink);

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Console Settings" }),
      ).toBeInTheDocument();
    });

    expect(settingsLink).toHaveAttribute("aria-current", "page");
    expect(overviewLink).not.toHaveAttribute("aria-current", "page");
  });

  it("shows API Online on /api/v1/health success and API Unavailable on failure", async () => {
    mockWorkspaceFetch({ healthOk: true });
    const firstMount = renderApp({ initialEntries: ["/overview"] });

    await waitFor(() => {
      expect(screen.getByTestId("header-api-status")).toHaveTextContent("API Online");
    });
    expect(screen.getByTestId("account-menu-trigger")).toHaveTextContent("Parth Kale");

    firstMount.unmount();

    mockWorkspaceFetch({ healthOk: false });

    renderApp({ initialEntries: ["/overview"] });

    await waitFor(() => {
      expect(screen.getByTestId("header-api-status")).toHaveTextContent(
        "API Unavailable",
      );
      expect(
        screen.getByRole("heading", { name: "API unavailable" }),
      ).toBeInTheDocument();
    });
  });
});

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIDEBAR_STORAGE_KEY } from "@/app/providers/layoutPreferencesContext.ts";
import { THEME_STORAGE_KEY } from "@/app/providers/themeContext.ts";
import { renderApp, TEST_AUTH_USER } from "@/test/renderWithProviders.tsx";

describe("SettingsPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("displays authenticated account details, switches themes, resets sidebar, and triggers logout", async () => {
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

        if (url.endsWith("/auth/logout")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                message: "Logged out successfully",
                data: null,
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
              uptime: 10,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }),
    );

    localStorage.setItem(SIDEBAR_STORAGE_KEY, "true");
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/settings"] });

    const accountCard = await screen.findByTestId("settings-account-card");
    expect(accountCard).toHaveTextContent(TEST_AUTH_USER.name);
    expect(accountCard).toHaveTextContent(TEST_AUTH_USER.email);

    const lightRadio = screen.getByTestId("settings-theme-light");
    const darkRadio = screen.getByTestId("settings-theme-dark");

    expect(darkRadio).toHaveAttribute("aria-checked", "true");
    await user.click(lightRadio);

    await waitFor(() => {
      expect(lightRadio).toHaveAttribute("aria-checked", "true");
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("light");
      expect(document.documentElement).toHaveClass("light");
    });

    const resetButton = screen.getByTestId("settings-reset-sidebar");
    await user.click(resetButton);

    await waitFor(() => {
      expect(localStorage.getItem(SIDEBAR_STORAGE_KEY)).toBeNull();
      expect(
        screen.getByRole("complementary", { name: "Primary workspace navigation" }),
      ).toHaveAttribute("data-collapsed", "false");
    });

    await user.click(screen.getByTestId("settings-logout-button"));
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    });
  });
});

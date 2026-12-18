import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SIDEBAR_STORAGE_KEY } from "@/app/providers/layoutPreferencesContext.ts";
import { THEME_STORAGE_KEY } from "@/app/providers/themeContext.ts";
import { renderApp } from "@/test/renderWithProviders.tsx";

describe("SettingsPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("switches themes via radio controls and resets sidebar preference", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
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
      ),
    );

    localStorage.setItem(SIDEBAR_STORAGE_KEY, "true");
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/settings"] });

    const lightRadio = await screen.findByTestId("settings-theme-light");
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
  });
});

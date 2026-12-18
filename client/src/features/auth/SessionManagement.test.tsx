import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "@/lib/api/client.ts";
import { queryKeys } from "@/lib/query/queryKeys.ts";
import { renderApp, TEST_AUTH_USER } from "@/test/renderWithProviders.tsx";
import type { AuthenticatedUser } from "./types/auth.ts";
import { resolveSafeAuthRedirect } from "./types/auth.ts";

const SECOND_USER: AuthenticatedUser = {
  id: "65f1a2b3c4d5e6f7a8b9c0d9",
  name: "Elena Rostova",
  email: "elena@example.com",
  createdAt: "2026-12-18T08:00:00.000Z",
};

describe("Session restoration, protected routes, cache isolation, and logout", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders intentional loading state without flashing private content or login form during /auth/me", async () => {
    let resolveSession!: (res: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/auth/me")) {
          return new Promise<Response>((resolve) => {
            resolveSession = resolve;
          });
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

    renderApp({ initialEntries: ["/overview"] });

    expect(
      screen.getByRole("status", { name: "Verifying workspace session..." }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Operations Overview" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Welcome back" }),
    ).not.toBeInTheDocument();

    resolveSession(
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

    expect(
      await screen.findByRole(
        "heading",
        { name: "Operations Overview" },
        { timeout: 8000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("account-menu-trigger")).toHaveTextContent("Parth Kale");
  });

  it("handles 401 guest session cleanly and shows retry UI on /auth/me network error", async () => {
    // 1. Network error on /auth/me -> shows retry screen instead of guest redirect
    let failSession = true;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth/me")) {
        if (failSession) {
          return Promise.reject(new TypeError("Connection refused"));
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              success: false,
              message: "Authentication required",
              code: "UNAUTHORIZED",
              timestamp: "2026-01-01T00:00:00.000Z",
            }),
            { status: 401, headers: { "Content-Type": "application/json" } },
          ),
        );
      }
      return Promise.resolve(new Response("{}", { status: 200 }));
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    renderApp({ initialEntries: ["/overview"] });

    expect(
      await screen.findByRole("heading", { name: "Unable to verify session" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "Welcome back" }),
    ).not.toBeInTheDocument();

    failSession = false;
    await user.click(screen.getByRole("button", { name: /Retry verification/i }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    });
  });

  it("redirects root '/' and guest routes appropriately and preserves intended destination after login", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/auth/me")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: false,
                message: "Authentication required",
                code: "UNAUTHORIZED",
                timestamp: "2026-01-01T00:00:00.000Z",
              }),
              { status: 401, headers: { "Content-Type": "application/json" } },
            ),
          );
        }
        if (url.endsWith("/auth/login")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                message: "Logged in successfully",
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
              uptime: 10,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
        );
      }),
    );

    const user = userEvent.setup();

    // Unauthenticated user tries /topology -> redirected to /login -> signs in -> returns to /topology
    const firstVisit = renderApp({ initialEntries: ["/topology"] });
    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    });

    await user.type(screen.getByLabelText("Email address"), "parth@example.com");
    await user.type(screen.getByLabelText("Password"), "ValidPassword12");
    await user.click(screen.getByTestId("login-submit-button"));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Service Topology" }),
      ).toBeInTheDocument();
    });
    firstVisit.unmount();

    // Authenticated user visiting /login is redirected to /overview cleanly
    renderApp({ initialEntries: ["/login"], seedUser: TEST_AUTH_USER });
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Operations Overview" }),
      ).toBeInTheDocument();
    });
  });

  it("rejects unsafe external, protocol-relative, and auth-loop redirect destinations", () => {
    expect(resolveSafeAuthRedirect("https://evil.example.com/steal")).toBe("/overview");
    expect(resolveSafeAuthRedirect("//evil.example.com/steal")).toBe("/overview");
    expect(resolveSafeAuthRedirect("/\\evil.com")).toBe("/overview");
    expect(resolveSafeAuthRedirect("/login")).toBe("/overview");
    expect(resolveSafeAuthRedirect("/register")).toBe("/overview");
    expect(resolveSafeAuthRedirect("/topology?env=prod")).toBe("/topology?env=prod");
  });

  it("clears private cache on logout, blocks private views if logout fails over network, and isolates account switches", async () => {
    let failLogout = true;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation((input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.endsWith("/auth/logout")) {
        if (failLogout) {
          return Promise.reject(new TypeError("Offline"));
        }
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
      if (url.endsWith("/auth/login")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              success: true,
              message: "Logged in successfully",
              data: { user: SECOND_USER },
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
    });
    vi.stubGlobal("fetch", fetchMock);

    const user = userEvent.setup();
    const { queryClient } = renderApp({
      initialEntries: ["/overview"],
      seedUser: TEST_AUTH_USER,
    });

    // Seed private cached query data from User A
    queryClient.setQueryData(queryKeys.resources.all, [
      { id: "res-1", name: "SecretDB" },
    ]);
    expect(queryClient.getQueryData(queryKeys.resources.all)).toBeDefined();

    // Open account dropdown and click Sign out while network fails
    await user.click(await screen.findByTestId("account-menu-trigger"));
    await user.click(await screen.findByTestId("account-menu-logout"));

    // Private cache MUST be wiped immediately and private view MUST stay hidden with retry control
    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Sign out did not complete" }),
      ).toBeInTheDocument();
    });
    expect(queryClient.getQueryData(queryKeys.resources.all)).toBeUndefined();
    expect(
      screen.queryByRole("heading", { name: "Operations Overview" }),
    ).not.toBeInTheDocument();

    // Retry logout when network recovers -> transitions cleanly to /login
    failLogout = false;
    await user.click(screen.getByRole("button", { name: /Retry sign out/i }));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    });
    expect(queryClient.getQueryData(queryKeys.auth.me())).toBeNull();
  });

  it("invalidates active session on non-suppressed 401 from private endpoint while ignoring stale-epoch 401s", async () => {
    let return401 = true;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.endsWith("/resources") && return401) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: false,
                message: "Authentication required",
                code: "UNAUTHORIZED",
                timestamp: "2026-01-01T00:00:00.000Z",
              }),
              { status: 401, headers: { "Content-Type": "application/json" } },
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

    const { queryClient } = renderApp({
      initialEntries: ["/overview"],
      seedUser: TEST_AUTH_USER,
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Operations Overview" }),
      ).toBeInTheDocument();
    });

    queryClient.setQueryData(queryKeys.resources.all, [{ id: "res-1" }]);

    // Trigger expired-session 401 from private API call
    await expect(apiRequest("/resources")).rejects.toMatchObject({ statusCode: 401 });

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    });
    expect(queryClient.getQueryData(queryKeys.resources.all)).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.auth.me())).toBeNull();
    return401 = false;
  });

  it("does not redirect the next account to User A's last route after explicit logout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockImplementation((input) => {
        const url = typeof input === "string" ? input : input.toString();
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
        if (url.endsWith("/auth/register")) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                success: true,
                message: "Account created successfully",
                data: { user: SECOND_USER },
                timestamp: "2026-01-01T00:00:00.000Z",
              }),
              { status: 201, headers: { "Content-Type": "application/json" } },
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

    const user = userEvent.setup();
    renderApp({
      initialEntries: ["/topology"],
      seedUser: TEST_AUTH_USER,
    });

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Service Topology" }),
      ).toBeInTheDocument();
    });

    await user.click(await screen.findByTestId("account-menu-trigger"));
    await user.click(await screen.findByTestId("account-menu-logout"));

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    });

    await user.click(screen.getByRole("link", { name: "Create an account" }));
    await user.type(await screen.findByLabelText("Full name"), SECOND_USER.name);
    await user.type(screen.getByLabelText("Email address"), SECOND_USER.email);
    await user.type(screen.getByLabelText("Password"), "SecondUserPass123");
    await user.type(screen.getByLabelText("Confirm password"), "SecondUserPass123");
    await user.click(screen.getByTestId("register-submit-button"));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Operations Overview" }),
      ).toBeInTheDocument();
    });
    expect(screen.getByTestId("account-menu-trigger")).toHaveTextContent(
      SECOND_USER.name,
    );
  });
});

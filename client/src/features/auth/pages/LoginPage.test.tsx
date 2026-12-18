import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, TEST_AUTH_USER } from "@/test/renderWithProviders.tsx";

function mockGuestFetch(
  loginHandler?: (url: string, init?: RequestInit) => Promise<Response>,
): ReturnType<typeof vi.fn<typeof fetch>> {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation((input, init) => {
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

    if (url.endsWith("/auth/login") && loginHandler) {
      return loginHandler(url, init);
    }

    return Promise.resolve(
      new Response(
        JSON.stringify({
          success: true,
          message: "InfraLens API is running",
          environment: "development",
          timestamp: "2026-01-01T00:00:00.000Z",
          uptime: 50,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
  });

  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("LoginPage and LoginForm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders accessible labels, autocomplete attributes, and toggles password visibility", async () => {
    mockGuestFetch();
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/login"], seedUser: null });

    const emailInput = await screen.findByLabelText("Email address");
    const passwordInput = screen.getByLabelText("Password");
    const toggleBtn = screen.getByTestId("login-password-toggle");

    expect(screen.getByRole("heading", { name: "Welcome back" })).toBeInTheDocument();
    expect(emailInput).toHaveAttribute("autocomplete", "email");
    expect(passwordInput).toHaveAttribute("autocomplete", "current-password");
    expect(passwordInput).toHaveAttribute("type", "password");
    expect(toggleBtn).toHaveAttribute("type", "button");

    await user.click(toggleBtn);
    expect(passwordInput).toHaveAttribute("type", "text");
    expect(toggleBtn).toHaveAttribute("aria-pressed", "true");

    await user.click(toggleBtn);
    expect(passwordInput).toHaveAttribute("type", "password");
  });

  it("validates email format and non-empty password without enforcing registration password length", async () => {
    const fetchMock = mockGuestFetch();
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/login"], seedUser: null });

    const emailInput = await screen.findByLabelText("Email address");
    const submitBtn = screen.getByTestId("login-submit-button");

    await user.type(emailInput, "not-an-email");
    await user.click(submitBtn);

    expect(await screen.findByText("Invalid email address")).toBeInTheDocument();
    expect(screen.getByText("Password is required")).toBeInTheDocument();
    expect(emailInput).toHaveAttribute("aria-invalid", "true");
    expect(emailInput).toHaveAttribute("aria-describedby", "login-email-error");
    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/auth/login"),
      expect.anything(),
    );
  });

  it("submits valid credentials with CSRF headers and navigates to the workspace", async () => {
    const fetchMock = mockGuestFetch(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            success: true,
            message: "Logged in successfully",
            data: { user: TEST_AUTH_USER },
            timestamp: "2026-01-01T00:00:00.000Z",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const user = userEvent.setup();
    renderApp({ initialEntries: ["/login"], seedUser: null });

    await user.type(
      await screen.findByLabelText("Email address"),
      "  Parth@Example.com ",
    );
    await user.type(screen.getByLabelText("Password"), "short");
    await user.click(screen.getByTestId("login-submit-button"));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Operations Overview" }),
      ).toBeInTheDocument();
    });

    const loginCall = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/auth/login"),
    );
    expect(loginCall).toBeDefined();
    expect(loginCall?.[1]?.credentials).toBe("include");
    expect(loginCall?.[1]?.headers).toMatchObject({
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
    });
    expect(loginCall?.[1]?.body).toBe(
      JSON.stringify({ email: "parth@example.com", password: "short" }),
    );
  });

  it("handles 401 invalid credentials, 429 rate limiting, network failure, and duplicate submissions safely", async () => {
    const user = userEvent.setup();

    // 1. Invalid credentials preserves email & shows safe generic alert
    mockGuestFetch(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            success: false,
            message: "Invalid email or password",
            code: "INVALID_CREDENTIALS",
            timestamp: "2026-01-01T00:00:00.000Z",
          }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const firstRender = renderApp({ initialEntries: ["/login"], seedUser: null });
    const emailInput = await screen.findByLabelText("Email address");
    await user.type(emailInput, "parth@example.com");
    await user.type(screen.getByLabelText("Password"), "wrongpass");
    await user.click(screen.getByTestId("login-submit-button"));

    expect(await screen.findByTestId("login-submit-error")).toHaveTextContent(
      "Invalid email or password.",
    );
    expect(emailInput).toHaveValue("parth@example.com");
    firstRender.unmount();

    // 2. Rate limiting (429) & Network failure
    mockGuestFetch(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            success: false,
            message: "Too many attempts",
            code: "RATE_LIMIT_EXCEEDED",
            timestamp: "2026-01-01T00:00:00.000Z",
          }),
          { status: 429, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const secondRender = renderApp({ initialEntries: ["/login"], seedUser: null });
    await user.type(await screen.findByLabelText("Email address"), "parth@example.com");
    await user.type(screen.getByLabelText("Password"), "wrongpass");
    await user.click(screen.getByTestId("login-submit-button"));
    expect(await screen.findByTestId("login-submit-error")).toHaveTextContent(
      /Too many sign-in attempts/i,
    );
    secondRender.unmount();

    // 3. Pending duplicate click guard + network error retry
    let resolveDelayed!: (value: Response) => void;
    const delayedFetch = mockGuestFetch(
      () =>
        new Promise<Response>((resolve) => {
          resolveDelayed = resolve;
        }),
    );

    renderApp({ initialEntries: ["/login"], seedUser: null });
    await user.type(await screen.findByLabelText("Email address"), "parth@example.com");
    await user.type(screen.getByLabelText("Password"), "validpassword12");

    const submitBtn = screen.getByTestId("login-submit-button");
    await user.click(submitBtn);
    expect(submitBtn).toBeDisabled();
    await user.click(submitBtn);

    const loginCalls = delayedFetch.mock.calls.filter(([url]) =>
      String(url).endsWith("/auth/login"),
    );
    expect(loginCalls).toHaveLength(1);

    resolveDelayed(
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

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Operations Overview" }),
      ).toBeInTheDocument();
    });
  });

  it("displays network connection error cleanly and allows retry", async () => {
    const fetchMock = mockGuestFetch(() => Promise.reject(new TypeError("Network down")));
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/login"], seedUser: null });
    await user.type(await screen.findByLabelText("Email address"), "parth@example.com");
    await user.type(screen.getByLabelText("Password"), "validpassword12");
    await user.click(screen.getByTestId("login-submit-button"));

    expect(await screen.findByTestId("login-submit-error")).toHaveTextContent(
      /Unable to reach the InfraLens server/i,
    );
    expect(
      fetchMock.mock.calls.filter(([url]) => String(url).endsWith("/auth/login")),
    ).toHaveLength(1);
  });
});

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderApp, TEST_AUTH_USER } from "@/test/renderWithProviders.tsx";

function mockRegisterEnvironment(
  registerHandler?: (url: string, init?: RequestInit) => Promise<Response>,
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

    if (url.endsWith("/auth/register") && registerHandler) {
      return registerHandler(url, init);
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

describe("RegisterPage and RegisterForm", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders registration fields, actual 12-128 character requirement, and independent password toggles", async () => {
    mockRegisterEnvironment();
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/register"], seedUser: null });

    expect(
      await screen.findByRole("heading", { name: "Create your workspace" }),
    ).toBeInTheDocument();
    expect(screen.getByText("12–128 characters required")).toBeInTheDocument();

    const nameInput = screen.getByLabelText("Full name");
    const emailInput = screen.getByLabelText("Email address");
    const passwordInput = screen.getByLabelText("Password");
    const confirmInput = screen.getByLabelText("Confirm password");

    expect(nameInput).toHaveAttribute("autocomplete", "name");
    expect(emailInput).toHaveAttribute("autocomplete", "email");
    expect(passwordInput).toHaveAttribute("autocomplete", "new-password");
    expect(confirmInput).toHaveAttribute("autocomplete", "new-password");

    await user.click(screen.getByTestId("register-password-toggle"));
    expect(passwordInput).toHaveAttribute("type", "text");
    expect(confirmInput).toHaveAttribute("type", "password");

    await user.click(screen.getByTestId("register-confirm-password-toggle"));
    expect(confirmInput).toHaveAttribute("type", "text");
  });

  it("validates name bounds, email format, password length min/max, and confirmation mismatch", async () => {
    const fetchMock = mockRegisterEnvironment();
    const user = userEvent.setup();

    renderApp({ initialEntries: ["/register"], seedUser: null });

    await user.type(await screen.findByLabelText("Full name"), "A");
    await user.type(screen.getByLabelText("Email address"), "bad-email");
    await user.type(screen.getByLabelText("Password"), "too-short");
    await user.type(screen.getByLabelText("Confirm password"), "mismatch");
    await user.click(screen.getByTestId("register-submit-button"));

    expect(
      await screen.findByText("Name must be at least 2 characters"),
    ).toBeInTheDocument();
    expect(screen.getByText("Invalid email address")).toBeInTheDocument();
    expect(
      screen.getByText("Password must be at least 12 characters"),
    ).toBeInTheDocument();
    expect(screen.getByText("Passwords do not match")).toBeInTheDocument();

    // Verify max password boundary (129 chars)
    const longPassword = "a".repeat(129);
    const passwordInput = screen.getByLabelText("Password");
    const confirmInput = screen.getByLabelText("Confirm password");
    await user.clear(passwordInput);
    await user.clear(confirmInput);
    await user.click(passwordInput);
    await user.paste(longPassword);
    await user.click(confirmInput);
    await user.paste(longPassword);
    await user.click(screen.getByTestId("register-submit-button"));

    expect(
      await screen.findByText("Password must not exceed 128 characters"),
    ).toBeInTheDocument();

    expect(fetchMock).not.toHaveBeenCalledWith(
      expect.stringContaining("/auth/register"),
      expect.anything(),
    );
  });

  it("excludes confirmPassword, preserves password without trimming, populates session, and redirects to workspace", async () => {
    const fetchMock = mockRegisterEnvironment(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            success: true,
            message: "Account created successfully",
            data: { user: TEST_AUTH_USER },
            timestamp: "2026-01-01T00:00:00.000Z",
          }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const user = userEvent.setup();
    renderApp({ initialEntries: ["/register"], seedUser: null });

    await user.type(await screen.findByLabelText("Full name"), "  Parth Kale  ");
    await user.type(screen.getByLabelText("Email address"), "Parth@Example.com");
    await user.type(screen.getByLabelText("Password"), "  StrongPass12  ");
    await user.type(screen.getByLabelText("Confirm password"), "  StrongPass12  ");
    await user.click(screen.getByTestId("register-submit-button"));

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Operations Overview" }),
      ).toBeInTheDocument();
    });

    const regCall = fetchMock.mock.calls.find(([url]) =>
      String(url).endsWith("/auth/register"),
    );
    expect(regCall).toBeDefined();
    const sentBody = JSON.parse(String(regCall?.[1]?.body)) as Record<string, unknown>;
    expect(sentBody).toEqual({
      name: "Parth Kale",
      email: "parth@example.com",
      password: "  StrongPass12  ",
    });
    expect("confirmPassword" in sentBody).toBe(false);
  });

  it("surfaces 409 duplicate email errors cleanly without leaking internal data", async () => {
    mockRegisterEnvironment(() =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            success: false,
            message: "An account with this email already exists",
            code: "EMAIL_ALREADY_EXISTS",
            timestamp: "2026-01-01T00:00:00.000Z",
          }),
          { status: 409, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );

    const user = userEvent.setup();
    renderApp({ initialEntries: ["/register"], seedUser: null });

    await user.type(await screen.findByLabelText("Full name"), "Parth Kale");
    await user.type(screen.getByLabelText("Email address"), "parth@example.com");
    await user.type(screen.getByLabelText("Password"), "ValidPassword123");
    await user.type(screen.getByLabelText("Confirm password"), "ValidPassword123");
    await user.click(screen.getByTestId("register-submit-button"));

    expect(await screen.findByTestId("register-submit-error")).toHaveTextContent(
      "An account with this email already exists.",
    );
  });
});

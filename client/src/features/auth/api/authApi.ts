import type { LoginInput, RegisterInput } from "@infralens/shared";
import { ApiClientError, apiRequest } from "@/lib/api/client.ts";
import type { AuthUserPayload, AuthenticatedUser } from "../types/auth.ts";

/**
 * Verifies the active HTTP-only cookie session via `GET /api/v1/auth/me`.
 * Returns `null` when unauthenticated (HTTP 401), while rethrowing network and
 * server errors so connection failures are not mistaken for guest state.
 */
export async function getCurrentUser(
  signal?: AbortSignal,
): Promise<AuthenticatedUser | null> {
  try {
    const payload = await apiRequest<AuthUserPayload>("/auth/me", {
      signal,
      suppressUnauthorizedHandler: true,
    });
    return payload.user;
  } catch (error: unknown) {
    if (error instanceof ApiClientError && error.statusCode === 401) {
      return null;
    }
    throw error;
  }
}

export async function loginUser(input: LoginInput): Promise<AuthenticatedUser> {
  const payload = await apiRequest<AuthUserPayload>("/auth/login", {
    method: "POST",
    body: input,
    suppressUnauthorizedHandler: true,
  });
  return payload.user;
}

export async function registerUser(input: RegisterInput): Promise<AuthenticatedUser> {
  const payload = await apiRequest<AuthUserPayload>("/auth/register", {
    method: "POST",
    body: {
      name: input.name,
      email: input.email,
      password: input.password,
    },
    suppressUnauthorizedHandler: true,
  });
  return payload.user;
}

export async function logoutUser(): Promise<void> {
  await apiRequest<null>("/auth/logout", {
    method: "POST",
    suppressUnauthorizedHandler: true,
  });
}

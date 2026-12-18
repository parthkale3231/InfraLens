import { loginSchema, registerSchema, type LoginInput } from "@infralens/shared";
import { z } from "zod";
import { APP_ROUTES } from "@/components/layout/navigation.ts";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface AuthUserPayload {
  user: AuthenticatedUser;
}

export { loginSchema, registerSchema, type LoginInput };

export const registerFormSchema = registerSchema
  .extend({
    confirmPassword: z.string().min(1, "Please confirm your password"),
  })
  .refine((values) => values.password === values.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export type RegisterFormInput = z.infer<typeof registerFormSchema>;

const AUTH_ROUTE_PATHS = new Set<string>(["/login", "/register"]);

/**
 * Validates a post-authentication navigation target so only internal app paths
 * (excluding /login and /register) are accepted.
 */
export function resolveSafeAuthRedirect(candidate: unknown): string {
  if (typeof candidate !== "string") {
    return APP_ROUTES.overview;
  }

  const trimmed = candidate.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.includes("\\")) {
    return APP_ROUTES.overview;
  }

  try {
    const parsed = new URL(trimmed, "https://infralens.local");
    if (parsed.origin !== "https://infralens.local") {
      return APP_ROUTES.overview;
    }

    if (
      parsed.pathname === "/" ||
      AUTH_ROUTE_PATHS.has(parsed.pathname) ||
      parsed.pathname.startsWith("//")
    ) {
      return APP_ROUTES.overview;
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return APP_ROUTES.overview;
  }
}

export function getUserInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 0);

  if (parts.length === 0) {
    return "U";
  }

  if (parts.length === 1) {
    return parts[0]!.slice(0, 2).toUpperCase();
  }

  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

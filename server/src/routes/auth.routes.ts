import { Router, type RequestHandler } from "express";
import {
  getCurrentUser,
  login,
  logout,
  register,
} from "../controllers/auth.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import {
  csrfProtection,
  requireJsonContentType,
  requireOptionalJsonContentType,
} from "../middlewares/csrf.middleware.js";
import {
  loginRateLimiter,
  registerRateLimiter,
} from "../middlewares/rateLimit.middleware.js";

export interface AuthRouterOptions {
  registerLimiter?: RequestHandler;
  loginLimiter?: RequestHandler;
}

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const router = Router();

  router.post(
    "/register",
    options.registerLimiter ?? registerRateLimiter,
    requireJsonContentType,
    csrfProtection,
    register,
  );

  router.post(
    "/login",
    options.loginLimiter ?? loginRateLimiter,
    requireJsonContentType,
    csrfProtection,
    login,
  );

  router.post("/logout", requireOptionalJsonContentType, csrfProtection, logout);

  router.get("/me", requireAuth, getCurrentUser);

  return router;
}

export default createAuthRouter();

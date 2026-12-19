import { Router } from "express";
import {
  createConnection,
  disconnectConnection,
  discoverResources,
  getConnectionById,
  importResources,
  listConnections,
  syncConnection,
  updateConnection,
  verifyConnection,
} from "../controllers/cloud.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import {
  csrfProtection,
  requireJsonContentType,
  requireOptionalJsonContentType,
} from "../middlewares/csrf.middleware.js";
import { cloudOperationRateLimiter } from "../middlewares/rateLimit.middleware.js";

const cloudRouter = Router();

cloudRouter.use(requireAuth);

cloudRouter.get("/connections", listConnections);
cloudRouter.post(
  "/connections",
  requireJsonContentType,
  csrfProtection,
  createConnection,
);
cloudRouter.get("/connections/:id", getConnectionById);
cloudRouter.patch(
  "/connections/:id",
  requireJsonContentType,
  csrfProtection,
  updateConnection,
);
cloudRouter.post(
  "/connections/:id/verify",
  cloudOperationRateLimiter,
  requireOptionalJsonContentType,
  csrfProtection,
  verifyConnection,
);
cloudRouter.post(
  "/connections/:id/discover",
  cloudOperationRateLimiter,
  requireOptionalJsonContentType,
  csrfProtection,
  discoverResources,
);
cloudRouter.post(
  "/connections/:id/import",
  cloudOperationRateLimiter,
  requireJsonContentType,
  csrfProtection,
  importResources,
);
cloudRouter.post(
  "/connections/:id/sync",
  cloudOperationRateLimiter,
  requireOptionalJsonContentType,
  csrfProtection,
  syncConnection,
);
cloudRouter.post(
  "/connections/:id/disconnect",
  requireOptionalJsonContentType,
  csrfProtection,
  disconnectConnection,
);

export default cloudRouter;

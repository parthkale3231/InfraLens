import { Router } from "express";
import {
  createDependency,
  deleteDependency,
  getFailureImpact,
  getResourceDependencies,
  getTopology,
} from "../controllers/dependency.controller.js";
import { getResourceRootCause } from "../controllers/rootCause.controller.js";
import {
  createResource,
  deleteResource,
  getResourceById,
  getResourceMetrics,
  getResourceStats,
  listResources,
  refreshResourceMetrics,
  updateResource,
} from "../controllers/resource.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import {
  csrfProtection,
  requireJsonContentType,
  requireOptionalJsonContentType,
} from "../middlewares/csrf.middleware.js";
import { cloudOperationRateLimiter } from "../middlewares/rateLimit.middleware.js";

const resourceRouter = Router();

resourceRouter.use(requireAuth);

// Static routes must be registered before /:id so "stats" and "topology"
// are never captured as a resource identifier parameter.
resourceRouter.get("/stats", getResourceStats);
resourceRouter.get("/topology", getTopology);

resourceRouter.get("/", listResources);
resourceRouter.post("/", requireJsonContentType, csrfProtection, createResource);
resourceRouter.get("/:id", getResourceById);
resourceRouter.patch("/:id", requireJsonContentType, csrfProtection, updateResource);
resourceRouter.delete(
  "/:id",
  requireOptionalJsonContentType,
  csrfProtection,
  deleteResource,
);

resourceRouter.post(
  "/:id/dependencies",
  requireJsonContentType,
  csrfProtection,
  createDependency,
);
resourceRouter.get("/:id/dependencies", getResourceDependencies);
resourceRouter.delete(
  "/:id/dependencies/:dependencyId",
  requireOptionalJsonContentType,
  csrfProtection,
  deleteDependency,
);
resourceRouter.get("/:id/impact", getFailureImpact);
resourceRouter.get("/:id/root-cause", getResourceRootCause);
resourceRouter.get("/:id/metrics", getResourceMetrics);
resourceRouter.post(
  "/:id/metrics/refresh",
  cloudOperationRateLimiter,
  requireJsonContentType,
  csrfProtection,
  refreshResourceMetrics,
);

export default resourceRouter;

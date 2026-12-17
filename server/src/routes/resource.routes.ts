import { Router } from "express";
import {
  createResource,
  deleteResource,
  getResourceById,
  getResourceStats,
  listResources,
  updateResource,
} from "../controllers/resource.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import {
  csrfProtection,
  requireJsonContentType,
  requireOptionalJsonContentType,
} from "../middlewares/csrf.middleware.js";

const resourceRouter = Router();

resourceRouter.use(requireAuth);

// Must be registered before /:id so "stats" is not matched as a resource identifier.
resourceRouter.get("/stats", getResourceStats);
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

export default resourceRouter;

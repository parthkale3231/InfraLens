import { Router } from "express";
import {
  getActiveSimulation,
  getSimulationById,
  getSimulationRootCause,
  listSimulations,
  recoverSimulation,
  startSimulation,
} from "../controllers/simulation.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import {
  csrfProtection,
  requireJsonContentType,
  requireOptionalJsonContentType,
} from "../middlewares/csrf.middleware.js";

const simulationRouter = Router();

simulationRouter.use(requireAuth);

// Static route must precede /:id so "active" is never parsed as an ObjectId.
simulationRouter.get("/active", getActiveSimulation);

simulationRouter.get("/", listSimulations);
simulationRouter.post("/", requireJsonContentType, csrfProtection, startSimulation);
simulationRouter.get("/:id", getSimulationById);
simulationRouter.get("/:id/root-cause/:resourceId", getSimulationRootCause);
simulationRouter.post(
  "/:id/recover",
  requireOptionalJsonContentType,
  csrfProtection,
  recoverSimulation,
);

export default simulationRouter;

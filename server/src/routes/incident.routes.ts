import { Router } from "express";
import {
  addInvestigationNote,
  createIncident,
  getIncidentById,
  getIncidentStats,
  getIncidentTimeline,
  listIncidents,
  updateIncidentStatus,
} from "../controllers/incident.controller.js";
import { getIncidentRootCause } from "../controllers/rootCause.controller.js";
import { requireAuth } from "../middlewares/auth.middleware.js";
import {
  csrfProtection,
  requireJsonContentType,
} from "../middlewares/csrf.middleware.js";

const incidentRouter = Router();

incidentRouter.use(requireAuth);

// Static routes must be registered before /:id so "stats" is never parsed as an ID.
incidentRouter.get("/stats", getIncidentStats);

incidentRouter.get("/", listIncidents);
incidentRouter.post("/", requireJsonContentType, csrfProtection, createIncident);
incidentRouter.get("/:id", getIncidentById);
incidentRouter.patch(
  "/:id/status",
  requireJsonContentType,
  csrfProtection,
  updateIncidentStatus,
);
incidentRouter.post(
  "/:id/notes",
  requireJsonContentType,
  csrfProtection,
  addInvestigationNote,
);
incidentRouter.get("/:id/timeline", getIncidentTimeline);
incidentRouter.get("/:id/root-cause", getIncidentRootCause);

export default incidentRouter;

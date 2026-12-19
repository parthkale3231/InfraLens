import express from "express";
import cors from "cors";
import helmet from "helmet";
import { pinoHttp } from "pino-http";
import { logger } from "./config/logger.js";
import { env } from "./config/env.js";
import cookieParser from "cookie-parser";
import authRouter from "./routes/auth.routes.js";
import cloudRouter from "./routes/cloud.routes.js";
import healthRouter from "./routes/health.routes.js";
import incidentRouter from "./routes/incident.routes.js";
import resourceRouter from "./routes/resource.routes.js";
import simulationRouter from "./routes/simulation.routes.js";
import { notFoundMiddleware } from "./middlewares/notFound.middleware.js";
import { errorMiddleware } from "./middlewares/error.middleware.js";

const app = express();
if (env.TRUST_PROXY !== false) {
  app.set("trust proxy", env.TRUST_PROXY);
}
app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

app.use(helmet());

app.use(
  cors({
    origin: env.CLIENT_URL,
    credentials: true,
  }),
);

app.use("/api/v1/auth", (_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true }));

app.use(cookieParser());

app.use("/api/v1/health", healthRouter);
app.use("/api/v1/auth", authRouter);
app.use("/api/v1/resources", resourceRouter);
app.use("/api/v1/cloud", cloudRouter);
app.use("/api/v1/incidents", incidentRouter);
app.use("/api/v1/simulations", simulationRouter);

app.use(notFoundMiddleware);
app.use(errorMiddleware);

export default app;

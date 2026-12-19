import pino from "pino";
import { env } from "./env.js";

export function createLogger(destination?: pino.DestinationStream): pino.Logger {
  return pino(
    {
      level: env.LOG_LEVEL,

      base: {
        service: "infralens-api",
        environment: env.NODE_ENV,
      },

      timestamp: pino.stdTimeFunctions.isoTime,

      redact: {
        paths: [
          "password",
          "token",
          "authorization",
          "MONGODB_URI",
          "req.headers.authorization",
          "req.headers.cookie",
          'req.headers["x-amz-security-token"]',
          "accessKeyId",
          "secretAccessKey",
          "sessionToken",
          "AccessKeyId",
          "SecretAccessKey",
          "SessionToken",
          "Credentials",
          "credentials",
          "*.accessKeyId",
          "*.secretAccessKey",
          "*.sessionToken",
          "*.SecretAccessKey",
          "*.SessionToken",
          "*.Credentials",
          "*.*.accessKeyId",
          "*.*.secretAccessKey",
          "*.*.sessionToken",
          "*.*.SecretAccessKey",
          "*.*.SessionToken",
          "*.*.Credentials",
          '*.headers["x-amz-security-token"]',
          "*.headers.authorization",
        ],
        censor: "[REDACTED]",
      },

      ...(env.NODE_ENV === "development" &&
        !destination && {
          transport: {
            target: "pino-pretty",
            options: {
              colorize: true,
              translateTime: "SYS:standard",
              ignore: "pid,hostname",
            },
          },
        }),
    },
    destination,
  );
}

export const logger = createLogger();

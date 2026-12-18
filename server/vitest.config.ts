import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // Bound concurrent MongoMemoryServer startups to avoid disk/CPU contention on Windows and CI.
    maxWorkers: 2,
    clearMocks: true,
    restoreMocks: true,
    env: {
      NODE_ENV: "test",
      PORT: "5000",
      CLIENT_URL: "http://localhost:5173",
      MONGODB_URI: "mongodb://127.0.0.1:27017/infralens_test",
      MONGODB_DB_NAME: "infralens_test",
      LOG_LEVEL: "fatal",
      SHUTDOWN_TIMEOUT_MS: "10000",
      JWT_SECRET: "infralens-test-only-jwt-secret-key-minimum-32-chars",
      JWT_EXPIRES_IN_SECONDS: "28800",
      JWT_ISSUER: "infralens-api",
      JWT_AUDIENCE: "infralens-client",
      AUTH_COOKIE_NAME: "infralens_session",
    },
  },
});

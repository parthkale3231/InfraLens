import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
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
    },
  },
});

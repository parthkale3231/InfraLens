import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    // Bound concurrent jsdom/Vite workers to prevent lazy-route cold-transform timeouts under heavy CPU load.
    maxWorkers: 2,
    testTimeout: 15000,
    clearMocks: true,
    restoreMocks: true,
    css: false,
  },
});

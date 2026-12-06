import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["integration/**/*.test.ts"],
    setupFiles: ["integration/env.ts"],
    // Every file boots its own server against its own database and port
    // (integration/env.ts derives them from the pool id), so files are
    // independent and run in parallel. The cap keeps the concurrent Vendure
    // servers within postgres's max_connections (each holds a connection pool).
    fileParallelism: true,
    maxWorkers: 4,
    onConsoleLog: (log) => !log.includes("Skipping de-duplication"),
    testTimeout: 60_000,
    hookTimeout: 180_000,
    server: {
      // The built server (dist/) is plain CommonJS and must load through
      // Node, not vite's transform.
      deps: { external: [/\/backend\/dist\//] },
    },
  },
});

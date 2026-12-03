import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { svelteTesting } from "@testing-library/svelte/vite";
import { fileURLToPath } from "node:url";

/**
 * Unit-test config for the order-form domain logic in `src/lib/*`
 * (pricing, validation, material handling, order-string formatting).
 *
 * Kept separate from `playwright.config.ts`: Playwright owns the browser-level
 * hydration checks in `tests/`, Vitest owns the fast pure-logic unit tests
 * co-located under `src/**`. The two never overlap (`tests/` is excluded here).
 */
export default defineConfig({
  plugins: [
    svelte(),
    svelteTesting(),
    // Serves the astro:env/client virtual module for unit tests with the
    // schema-default values from astro.config.ts, so modules like
    // order/submit.ts (which read PUBLIC_VENDURE_API_URL through the env
    // schema) resolve in plain Vitest.
    {
      name: "astro-env-client-shim",
      resolveId(id) {
        if (id === "astro:env/client") {
          return "\0astro-env-client";
        }
      },
      load(id) {
        if (id === "\0astro-env-client") {
          return 'export const GTM_ID = "GTM-TEST";\nexport const PUBLIC_VENDURE_API_URL = "http://localhost:4000";';
        }
      },
    },
  ],
  resolve: {
    alias: { "@": fileURLToPath(new URL("src", import.meta.url)) },
    tsconfigPaths: true,
  },
  test: {
    include: ["src/**/*.test.ts", "eslint/**/*.test.ts", "scripts/**/*.test.ts"],
    exclude: ["tests/**", "node_modules/**", "dist/**"],
    environment: "node",
  },
});

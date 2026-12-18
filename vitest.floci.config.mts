import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

/** The Silo against a running Floci (docs/silo-operations.md). Not part of `npm test`. */
export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    globals: true,
    environment: "node",
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/floci/*.floci.ts"],
    testTimeout: 180_000,
    hookTimeout: 180_000,
  },
});

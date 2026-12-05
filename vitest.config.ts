import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Network-dependent; run with `npm run test:live`.
    exclude: ["test/live/**", "**/node_modules/**"],
    environment: "node",
  },
});

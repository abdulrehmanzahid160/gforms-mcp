import { defineConfig } from "vitest/config";

// Network-dependent checks against the real Google Forms service. Not part of `npm test`.
export default defineConfig({
  test: {
    include: ["test/live/**/*.test.ts"],
    environment: "node",
  },
});

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    // The two App composition tests render every view at once. 5s was the Vitest default and
    // they timed out under worker contention even though each passed in isolation. Keep a
    // finite timeout so real hangs still fail; cap workers so the CI runner is not starved.
    testTimeout: 15_000,
    hookTimeout: 15_000,
    maxWorkers: 4,
    minWorkers: 1,
  },
});

import { defineConfig } from "vitest/config";
import renderer from "./vite.renderer.config.ts";

// Only for code that runs in the window. Tests of the main process and the CLI
// are in test/*.test.ts and run on plain Node.
export default defineConfig({
  resolve: renderer.resolve,
  test: {
    environment: "jsdom",
    include: ["test/renderer/**/*.test.ts"],
    setupFiles: ["test/renderer/setup.ts"],
  },
});

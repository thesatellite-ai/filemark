import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { thirdPartyNotices } from "../../scripts/noticesPlugin.mjs";

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: at("src/renderer"),
  base: "./",
  plugins: [react(), tailwindcss(), thirdPartyNotices()],
  resolve: {
    // The window runs the extension's own shell, not a copy of it.
    alias: { "@": at("../chrome-ext/src") },
    // One React and one store, whichever package asks.
    dedupe: ["react", "react-dom", "zustand", "@filemark/core", "@filemark/mdx"],
  },
  build: {
    outDir: at("out/renderer"),
    emptyOutDir: true,
    // Only Electron's own Chromium loads this.
    target: "chrome140",
    modulePreload: false,
    chunkSizeWarningLimit: 4000,
  },
});

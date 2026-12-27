import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  // tsup would need the compiler API for this, which TypeScript 7 no longer ships.
  onSuccess: "tsc --declaration --emitDeclarationOnly",
  sourcemap: true,
  clean: true,
  external: ["react", "react-dom"],
  target: "es2022",
});

// Bundles the main process, the preload script and the CLI into out/, with
// nothing left to load from node_modules at run time. `--test` bundles the tests.
import { build } from "esbuild";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const extension = join(root, "../chrome-ext/src");

// src/main/fileRules.ts takes its two lists from the extension. That file also
// imports viewers and browser storage, which are not needed here, so every
// package the extension's code imports becomes an empty stand-in.
const stubExtensionPackages = {
  name: "stub-extension-packages",
  setup(b) {
    b.onResolve({ filter: /^[^.]/ }, (args) =>
      args.importer.startsWith(extension) ? { path: args.path, namespace: "stub", sideEffects: false } : undefined,
    );
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      // The bundler copies a module's own keys but keeps its prototype, so the
      // answer-anything object has to be the prototype.
      contents: "const any = new Proxy(function () {}, { get: () => any, apply: () => any }); module.exports = Object.create(any);",
      loader: "js",
    }));
  },
};

const shared = {
  absWorkingDir: root,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node24",
  external: ["electron"],
  define: { __VERSION__: JSON.stringify(version) },
  plugins: [stubExtensionPackages],
  logLevel: "warning",
};

if (process.argv.includes("--test")) {
  const tests = readdirSync(join(root, "test")).filter((f) => f.endsWith(".test.ts"));
  await build({ ...shared, entryPoints: tests.map((t) => `test/${t}`), outdir: "out/test", outExtension: { ".js": ".cjs" } });
} else {
  await Promise.all([
    build({ ...shared, entryPoints: ["src/main/index.ts"], outfile: "out/main/index.cjs", sourcemap: "inline" }),
    build({ ...shared, entryPoints: ["src/preload/index.ts"], outfile: "out/preload/index.cjs" }),
    build({ ...shared, entryPoints: ["src/cli/index.ts"], outfile: "out/cli/cli.cjs" }),
  ]);
}

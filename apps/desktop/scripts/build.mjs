// Bundles the main process, the preload script and the CLI into out/, with
// nothing left to load from node_modules at run time. `--test` bundles the tests.
import { build } from "esbuild";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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

// "./guide.md?raw" is the file's text, as Vite reads it in the window's code.
// The skill's guides are bundled into the command line this way.
const rawText = {
  name: "raw-text",
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (args) => ({ path: resolve(args.resolveDir, args.path.slice(0, -"?raw".length)), namespace: "raw" }));
    b.onLoad({ filter: /.*/, namespace: "raw" }, (args) => ({ contents: readFileSync(args.path, "utf8"), loader: "text", watchFiles: [args.path] }));
  },
};

// The same stand-in for electron in the test bundle.
const stubElectron = {
  name: "stub-electron",
  setup(b) {
    b.onResolve({ filter: /^electron$/ }, (args) => ({ path: args.path, namespace: "stub", sideEffects: false }));
  },
};

// The command line runs as plain Node, where there is no electron module. It
// shares the main process's handlers to answer reading commands with the app
// closed; those never touch electron, so any use of it there is a fault to show.
const cliElectron = {
  name: "cli-electron",
  setup(b) {
    b.onResolve({ filter: /^electron$/ }, (args) => ({ path: args.path, namespace: "cli-electron" }));
    b.onLoad({ filter: /.*/, namespace: "cli-electron" }, () => ({
      contents:
        'const quiet = new Set(["__esModule", "default", "then"]); module.exports = Object.create(new Proxy({}, { get(_t, key) { if (typeof key === "symbol" || quiet.has(key)) return undefined; throw new Error("A command that only reads needed the running app (electron." + String(key) + ")."); } }));',
      loader: "js",
    }));
  },
};

// The diagram check has no page, so mermaid gets a stand-in for its page cleaner.
const diagramCheck = {
  name: "diagram-check",
  setup(b) {
    b.onResolve({ filter: /^dompurify$/ }, () => ({ path: join(root, "scripts/domStandIn.mjs") }));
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
  plugins: [stubExtensionPackages, rawText],
  logLevel: "warning",
};

const buildDiagramCheck = (outfile) => build({ ...shared, entryPoints: ["src/main/check/diagramCheck.ts"], outfile, minify: true, plugins: [...shared.plugins, diagramCheck] });

if (process.argv.includes("--test")) {
  const tests = readdirSync(join(root, "test")).filter((f) => f.endsWith(".test.ts"));
  await Promise.all([
    build({
      ...shared,
      entryPoints: tests.map((t) => `test/${t}`),
      outdir: "out/test",
      outExtension: { ".js": ".cjs" },
      // Tests run in plain Node, where require("electron") only fetches the binary
      // on first use, and two test files fetching it at once break each other.
      plugins: [...shared.plugins, stubElectron],
    }),
    // The project search runs in this worker, next to the code that starts it.
    build({ ...shared, entryPoints: ["src/main/searchWorker.ts"], outfile: "out/test/searchWorker.cjs" }),
    buildDiagramCheck("out/test/diagramCheck.cjs"),
    // The command line as it ships, for the test that runs it as its own process.
    build({ ...shared, entryPoints: ["src/cli/index.ts"], outfile: "out/test/filemark-cli.cjs", plugins: [...shared.plugins, cliElectron] }),
  ]);
} else {
  await Promise.all([
    build({ ...shared, entryPoints: ["src/main/index.ts"], outfile: "out/main/index.cjs", sourcemap: "inline" }),
    build({ ...shared, entryPoints: ["src/preload/index.ts"], outfile: "out/preload/index.cjs" }),
    build({ ...shared, entryPoints: ["src/cli/index.ts"], outfile: "out/cli/cli.cjs", plugins: [...shared.plugins, cliElectron] }),
    build({ ...shared, entryPoints: ["src/main/searchWorker.ts"], outfile: "out/main/searchWorker.cjs" }),
    // The command searches by itself while the app is closed.
    build({ ...shared, entryPoints: ["src/main/searchWorker.ts"], outfile: "out/cli/searchWorker.cjs" }),
    buildDiagramCheck("out/main/diagramCheck.cjs"),
    buildDiagramCheck("out/cli/diagramCheck.cjs"),
  ]);
}

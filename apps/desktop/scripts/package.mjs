// Makes release/mac-arm64/Filemark.app from out/. The app is packed from a
// clean staging folder with no dependencies, so workspace links can't leak in.
// Options: --renderer DIR (pages to pack), --out DIR, --test-build (the app has
// no Dock icon even while it starts; use with FILEMARK_HEADLESS=1, never ship it).
import { build, Platform, Arch } from "electron-builder";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkFreshPackages } from "./freshPackages.mjs";

// Same name as TEST_BUILD_FILE in src/shared/testBuild.ts.
const TEST_BUILD_FILE = "test-build";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values } = parseArgs({ options: { renderer: { type: "string" }, out: { type: "string" }, "test-build": { type: "boolean" } } });
const renderer = resolve(values.renderer ?? join(root, "out/renderer"));
const output = resolve(values.out ?? join(root, "release"));
if (!existsSync(join(renderer, "index.html"))) throw new Error(`No pages in ${renderer}. Run: pnpm build:renderer`);
checkFreshPackages(renderer);

const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const electronDir = dirname(createRequire(import.meta.url).resolve("electron/package.json"));
const { version: electronVersion } = JSON.parse(readFileSync(join(electronDir, "package.json"), "utf8"));
// Installing the npm package doesn't download Electron itself; this does, once.
execFileSync(process.execPath, [join(electronDir, "install.js")], { stdio: "inherit" });

const stage = mkdtempSync(join(tmpdir(), "filemark-pack-"));
try {
  for (const part of ["main", "preload"]) cpSync(join(root, "out", part), join(stage, "out", part), { recursive: true });
  cpSync(renderer, join(stage, "out/renderer"), { recursive: true });
  cpSync(join(root, "out/cli/cli.cjs"), join(stage, "resources/cli.cjs"));
  for (const file of ["searchWorker.cjs", "diagramCheck.cjs"]) cpSync(join(root, "out/cli", file), join(stage, "resources", file));
  cpSync(join(root, "build/filemark.sh"), join(stage, "resources/bin/filemark"));
  chmodSync(join(stage, "resources/bin/filemark"), 0o755);
  writeSkill(join(stage, "resources/skills/filemark-desktop"));
  writeFileSync(
    join(stage, "package.json"),
    JSON.stringify({ name: "filemark", productName: "Filemark", version: pkg.version, description: pkg.description, author: pkg.author, main: pkg.main }),
  );
  makeIcon(join(stage, "icon.icns"));
  // The mark of a test build, read before anything else by the app and its
  // command (src/shared/testBuild.ts): they refuse to run without a test home.
  if (values["test-build"]) for (const dir of ["out", "resources"]) writeFileSync(join(stage, dir, TEST_BUILD_FILE), "");

  await build({
    projectDir: stage,
    targets: Platform.MAC.createTarget("dir", Arch.arm64),
    publish: "never",
    config: {
      appId: "com.khanakia.filemark",
      productName: "Filemark",
      directories: { output },
      electronVersion,
      electronDist: join(electronDir, "dist"),
      npmRebuild: false,
      files: ["out/**/*", "package.json"],
      extraResources: [{ from: "resources", to: "." }],
      mac: {
        icon: "icon.icns",
        category: "public.app-category.developer-tools",
        identity: "-",
        hardenedRuntime: false,
        gatekeeperAssess: false,
        extendInfo: {
          ...(values["test-build"] && { LSUIElement: true }),
          // Lets folders and documents be dropped on the dock icon. "Alternate"
          // means Filemark never becomes the default app by itself.
          CFBundleDocumentTypes: [
            { CFBundleTypeName: "Folder", CFBundleTypeRole: "Viewer", LSHandlerRank: "Alternate", LSItemContentTypes: ["public.folder"] },
            {
              CFBundleTypeName: "Document",
              CFBundleTypeRole: "Viewer",
              LSHandlerRank: "Alternate",
              LSItemContentTypes: ["net.daringfireball.markdown", "public.json", "public.comma-separated-values-text", "public.tab-separated-values-text"],
            },
          ],
        },
      },
    },
  });
} finally {
  rmSync(stage, { recursive: true, force: true });
}

/** The guides as a plain skill folder, for linking into an agent's skills
 *  folder. The command reference is written by the CLI from its own commands. */
function writeSkill(target) {
  const source = join(root, "src/cli/skill");
  mkdirSync(join(target, "references"), { recursive: true });
  cpSync(join(source, "SKILL.md"), join(target, "SKILL.md"));
  cpSync(join(source, "playbooks"), join(target, "playbooks"), { recursive: true });
  const cli = execFileSync(process.execPath, [join(root, "out/cli/cli.cjs"), "skills", "get", "cli"], { encoding: "utf8" });
  writeFileSync(join(target, "references/cli.md"), cli);
}

/** The brand icon on the standard Mac icon grid: 824 of 1024 px, with margin. */
function makeIcon(target) {
  const set = join(stage, "icon.iconset");
  mkdirSync(set);
  const art = readFileSync(join(root, "../../brand/icon.svg"), "utf8").replace("<svg ", '<svg x="100" y="100" width="824" height="824" ');
  const svg = join(stage, "icon.svg");
  writeFileSync(svg, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${art}</svg>`);
  for (const size of [16, 32, 128, 256, 512]) {
    for (const scale of [1, 2]) {
      const px = String(size * scale);
      const name = `icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`;
      execFileSync("rsvg-convert", ["-w", px, "-h", px, svg, "-o", join(set, name)]);
    }
  }
  execFileSync("iconutil", ["-c", "icns", set, "-o", target]);
}

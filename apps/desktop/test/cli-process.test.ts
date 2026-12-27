import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { AppState } from "../src/main/state";

// The other tests fake electron, so a reading command that needs it would pass
// there and fail only in the installed command line. This one runs the built
// command line file as its own process, as the installed one runs.
const cli = join(__dirname, "filemark-cli.cjs");

const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-cli-process-")));
const home = join(root, "home");
const site = join(root, "site");
mkdirSync(join(site, "docs"), { recursive: true });
writeFileSync(join(site, "docs", "PLAN.md"), "# Plan\n\n## Build order\n\n- [ ] Write the intro @alice\n\nTODO the intro\n");
const state = new AppState(home);
state.addProject([site], "site");
state.flush();
state.settings.close();

// The command line starts the app bundle around the program running it. Run it
// from a made-up bundle whose program only leaves a mark, so a start that
// should not happen is seen, and nothing real opens.
const bundle = join(root, "Fake.app");
const macos = join(bundle, "Contents", "MacOS");
mkdirSync(macos, { recursive: true });
const node = join(macos, "node");
try {
  linkSync(process.execPath, node);
} catch {
  copyFileSync(process.execPath, node);
  chmodSync(node, 0o755);
}
// A node that loads its library from next to itself (Homebrew's) finds it there.
const libraries = join(dirname(process.execPath), "..", "lib");
if (existsSync(libraries)) symlinkSync(libraries, join(bundle, "Contents", "lib"));
// The command line starts only a bundle that holds a command line file.
mkdirSync(join(bundle, "Contents", "Resources"));
writeFileSync(join(bundle, "Contents", "Resources", "cli.cjs"), "");
const started = join(root, "started");
writeFileSync(join(macos, "mark"), `#!/bin/sh\ntouch '${started}'\n`);
chmodSync(join(macos, "mark"), 0o755);
writeFileSync(
  join(bundle, "Contents", "Info.plist"),
  '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleExecutable</key><string>mark</string><key>CFBundleIdentifier</key><string>test.filemark.mark</string><key>LSBackgroundOnly</key><true/></dict></plist>\n',
);

function run(...args: string[]) {
  const r = spawnSync(node, [cli, ...args, "--json"], {
    cwd: site,
    env: { PATH: process.env.PATH, HOME: root, FILEMARK_HOME: home },
    encoding: "utf8",
    timeout: 20_000,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test("the built command line has no electron in it", () => {
  assert.ok(!/require\(["']electron["']\)/.test(readFileSync(cli, "utf8")));
});

test("reading commands answer from the stored files with no app, and start nothing", () => {
  const before = readdirSync(home).sort();
  for (const args of [
    ["project", "list"],
    ["files", "site"],
    ["tasks", "site"],
    ["search", "TODO", "--project", "site"],
    ["file", "text", "docs/PLAN.md"],
    ["group", "list", "site"],
    ["settings", "list"],
  ]) {
    const r = run(...args);
    assert.equal(r.code, 0, `${args.join(" ")}: ${r.err}${r.out}`);
    assert.equal(JSON.parse(r.out).ok, true, args.join(" "));
  }
  assert.match(run("file", "text", "docs/PLAN.md").out, /Write the intro/);
  assert.ok(!existsSync(started), "a reading command started the app");
  assert.deepEqual(readdirSync(home).sort(), before, "a reading command left something in the data folder");
});

test("a command that needs a window says not_running, exit 1, and starts nothing", () => {
  const r = run("view", "show", "--project", "site");
  assert.equal(r.code, 1);
  assert.equal(JSON.parse(r.out).error.code, "not_running");
  assert.ok(!existsSync(started));
});

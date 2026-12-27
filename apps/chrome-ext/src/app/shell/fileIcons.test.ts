import { describe, expect, it } from "vitest";
import { FileBraces, FileCode, FileDatabase, FileImage, FileKey, FileLock, FileText, Folder, FolderOpen, GitBranch, File } from "lucide-react";
import { fileIconOf, folderIconOf, toneColor, type IconTone } from "./fileIcons";

describe("fileIconOf", () => {
  it("gives each type Filemark opens its own look", () => {
    const looks = ["a.md", "a.mdx", "a.json", "a.csv", "a.sql", "a.prisma"].map((n) => fileIconOf(n));
    const same = looks.filter((a, i) => looks.some((b, j) => j !== i && a.Icon === b.Icon && a.tone === b.tone));
    expect(same).toEqual([]);
    expect(fileIconOf("notes.md")).toMatchObject({ Icon: FileText, tone: "blue" });
    expect(fileIconOf("page.mdx")).toMatchObject({ Icon: FileText, tone: "violet" });
    expect(fileIconOf("a.jsonc")).toEqual(fileIconOf("a.json"));
    expect(fileIconOf("a.json").Icon).toBe(FileBraces);
    expect(fileIconOf("a.tsv")).toEqual(fileIconOf("a.csv"));
    expect(fileIconOf("schema.dbml")).toEqual(fileIconOf("schema.prisma"));
    expect(fileIconOf("q.sql").Icon).toBe(FileDatabase);
  });

  it("knows common project files", () => {
    expect(fileIconOf("App.tsx")).toMatchObject({ Icon: FileCode, tone: "sky" });
    expect(fileIconOf("index.js").tone).toBe("yellow");
    for (const name of ["a.css", "a.html", "a.yaml", "a.yml", "a.toml", "main.go", "app.py", "lib.rs", "run.sh"]) {
      expect(fileIconOf(name).tone, name).not.toBe("plain");
    }
    expect(fileIconOf("logo.PNG").Icon).toBe(FileImage);
    expect(fileIconOf("logo.svg").Icon).toBe(FileImage);
  });

  it("reads whole names before the extension", () => {
    expect(fileIconOf("pnpm-lock.yaml").Icon).toBe(FileLock);
    expect(fileIconOf("package-lock.json").Icon).toBe(FileLock);
    expect(fileIconOf("Cargo.lock").Icon).toBe(FileLock);
    expect(fileIconOf(".gitignore").Icon).toBe(GitBranch);
    expect(fileIconOf("docs/.gitattributes").Icon).toBe(GitBranch);
    for (const name of [".env", ".env.local", ".env.production", "prod.env"]) expect(fileIconOf(name).Icon, name).toBe(FileKey);
  });

  it("falls back to a plain file for names it does not know", () => {
    expect(fileIconOf("Makefile")).toMatchObject({ Icon: File, tone: "plain" });
    expect(fileIconOf("a.weird")).toMatchObject({ Icon: File, tone: "plain" });
    expect(fileIconOf("").tone).toBe("plain");
  });

  it("shows folders open or closed", () => {
    expect(folderIconOf(false)).toMatchObject({ Icon: Folder, tone: "folder" });
    expect(folderIconOf(true)).toMatchObject({ Icon: FolderOpen, tone: "folder" });
  });
});

describe("icon colours", async () => {
  // Read from disk: the test runner hands a stylesheet over empty. This app's
  // types have no node, so the module is named at run time.
  const fs = "node:fs";
  const { readFileSync } = (await import(/* @vite-ignore */ fs)) as { readFileSync(path: URL, encoding: "utf8"): string };
  const blocks: string[] = readFileSync(new URL("./fileIcons.css", import.meta.url), "utf8").split("}");
  const tones = (block: string): string[] => [...block.matchAll(/--fv-icon-([a-z]+):/g)].map((m) => m[1]!);

  it("has a light and a dark value for every tone", () => {
    const used: IconTone[] = ["blue", "violet", "indigo", "sky", "cyan", "teal", "green", "lime", "yellow", "amber", "orange", "red", "pink", "folder"];
    const light = blocks.find((b) => b.includes(":root {"))!;
    const dark = blocks.find((b) => b.includes('html:is([data-theme="dark"], [data-theme="neon"]) {'))!;
    expect(tones(light).sort()).toEqual([...used].sort());
    expect(tones(dark).sort()).toEqual([...used].sort());
    for (const tone of used) expect(toneColor(tone)).toBe(`var(--fv-icon-${tone})`);
    expect(toneColor("plain")).toBe("var(--muted-foreground)");
  });
});

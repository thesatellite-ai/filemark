import { homedir } from "node:os";
import { NO_FOLDERS } from "../shared/noFolders";

/* The shapes the app answers with; see `Commands.run` in src/main/commands.ts. */
interface ProjectInfo {
  id: string;
  name: string;
  open: boolean;
  folders: { path: string; missing: boolean }[];
  created?: boolean;
  wasOpen?: boolean;
}

const short = (path: string): string => {
  const home = homedir();
  return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
};

function folderLines(p: ProjectInfo): string[] {
  if (p.folders.length === 0) return [`    (${NO_FOLDERS})`];
  return p.folders.map((f) => `    ${short(f.path)}${f.missing ? "  (not found)" : ""}`);
}

const projectLines = (p: ProjectInfo): string => [`${p.open ? "●" : "○"} ${p.name}  ${p.id}`, ...folderLines(p)].join("\n");

export function render(command: string, data: unknown): string {
  switch (command) {
    case "status": {
      const s = data as { running: boolean; version: string; pid: number; projects: number; open: ProjectInfo[] };
      if (!s.running) return "Filemark is not running.";
      const open = s.open.length ? `Open:\n${s.open.map(projectLines).join("\n")}` : "No project is open.";
      return `Filemark ${s.version} is running (pid ${s.pid}), ${s.projects} project${s.projects === 1 ? "" : "s"}.\n${open}`;
    }
    case "project list": {
      const list = data as ProjectInfo[];
      return list.length ? list.map(projectLines).join("\n") : "No projects yet. Add one: filemark project add .";
    }
    case "project add":
      return addedText(data as ProjectInfo);
    case "project open":
      return `Opened ${(data as ProjectInfo).name}`;
    case "project close": {
      const p = data as ProjectInfo;
      return p.wasOpen ? `Closed ${p.name}` : `${p.name} was not open`;
    }
    case "project rename":
      return `Renamed to ${(data as ProjectInfo).name}`;
    case "project remove":
      return `Removed ${(data as ProjectInfo).name} from Filemark. Its folders were not touched.`;
    case "folder add":
    case "folder remove":
      return projectLines(data as ProjectInfo);
    case "files":
      return (data as { path: string }[]).map((f) => f.path).join("\n") || "No files that Filemark can show.";
    case "open": {
      if ("created" in (data as object)) return addedText(data as ProjectInfo);
      const f = data as { path: string; project: string; shown: boolean };
      return `Opened ${short(f.path)} in ${f.project}${f.shown ? "" : " (the window has not confirmed it yet)"}`;
    }
    case "tab list": {
      const tabs = data as { path: string; active: boolean }[];
      return tabs.length ? tabs.map((t) => `${t.active ? "▸" : " "} ${t.path}`).join("\n") : "No open tabs.";
    }
    case "tab close":
      return `Closed ${short((data as { path: string }).path)}`;
    case "search": {
      const r = data as { hits: { path: string; line: number | null; text: string }[]; truncated: boolean; skipped: string[] };
      const lines = r.hits.map((h) => (h.line === null ? `${h.path}: (file name)` : `${h.path}:${h.line}: ${h.text}`));
      if (!r.hits.length) lines.push("Nothing found.");
      if (r.truncated) lines.push("There are more results. Raise --limit to see them.");
      if (r.skipped.length) lines.push(`Not searched (too large or unreadable): ${r.skipped.join(", ")}`);
      return lines.join("\n");
    }
    default:
      return JSON.stringify(data, null, 2);
  }
}

const addedText = (p: ProjectInfo): string =>
  `${p.created ? "Added" : "Already a project:"} ${p.name}${p.open ? " (open)" : ""}\n${folderLines(p).join("\n")}`;

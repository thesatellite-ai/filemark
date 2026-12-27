import { createTwoFilesPatch } from "diff";
import { readFile } from "node:fs/promises";
import { fileId } from "../../shared/contract";
import type { CommandContext } from "../commands/handlers";
import { UserError } from "../errors";
import { unsavedList } from "./actions";
import { decodeText } from "./disk";

/** What `file compare --diff` prints: the differences as a plain unified diff, "" when there are none. */
export interface CompareDiff {
  path: string;
  with: string | null;
  project: string;
  diff: string;
}

async function diskText(path: string): Promise<string> {
  const bytes = await readFile(path).catch(() => null);
  if (!bytes) throw new UserError("not_found", `No file at ${path}`);
  const decoded = decodeText(bytes);
  if ("readOnly" in decoded) throw new UserError("invalid", `${path} can't be compared as text. ${decoded.readOnly}`);
  return decoded.text;
}

/**
 * The two files, or a file's unsaved text against the disk, the same pair a
 * compare tab shows, without a window: read from the disk and the stored
 * unsaved text.
 */
export async function compareDiff(c: CommandContext, path: string, other: string | undefined): Promise<CompareDiff> {
  const { project, address } = c.locate(path);
  const left = await diskText(c.pathOf(project, address) ?? path);
  let right: string;
  if (other !== undefined) {
    const second = c.locate(other);
    if (second.project.id !== project.id) throw new UserError("invalid", "Both files must be in the same project to compare them.");
    right = await diskText(c.pathOf(project, second.address) ?? other);
  } else {
    // No unsaved text: the window's text is the disk's.
    right = unsavedList(c, project).find((u) => fileId(u.file) === fileId(address))?.text ?? left;
  }
  const labels = other !== undefined ? [path, other] : [`${path} (disk)`, `${path} (unsaved)`];
  // Its first line is a row of "=", which unified diffs elsewhere don't have.
  const diff = left === right ? "" : createTwoFilesPatch(labels[0]!, labels[1]!, left, right, "", "", { context: 3 }).split("\n").slice(1).join("\n");
  return { path, with: other ?? null, project: project.name, diff };
}

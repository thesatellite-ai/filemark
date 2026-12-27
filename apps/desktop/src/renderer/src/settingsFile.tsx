import { FileCog } from "lucide-react";
import { create } from "zustand";
import { useLibrary } from "@/app/store";
import { Button } from "@/components/ui/button";
import { fileId, type SettingsFileCheck } from "../../shared/contract";
import { SETTINGS_FILE_ADDRESS } from "../../shared/settingsAddress";
import { attempt, bridge } from "./bridge";
import { openFile } from "./tabActions";
import { useWindow } from "./windowState";

/**
 * settings.jsonc as the window knows it: where it is and what is wrong in it.
 * Main reads the file; the window shows its problems and opens it.
 */

interface SettingsFileState {
  path: string;
  check: SettingsFileCheck | null;
}

export const useSettingsFile = create<SettingsFileState>(() => ({ path: "", check: null }));

/** The first problem, in one line: "Line 3: A comma is missing here." */
export function problemLine(check: SettingsFileCheck | null): string | null {
  const first = check?.errors[0] ?? check?.warnings[0];
  return first ? `Line ${first.line}: ${first.reason}` : null;
}

function noticeOf(check: SettingsFileCheck): string | null {
  const line = problemLine(check);
  if (!line) return null;
  const more = check.errors.length + check.warnings.length > 1 ? " More: filemark settings check" : "";
  return check.ok ? `settings.jsonc: ${line}${more}` : `settings.jsonc can't be read; the last good settings stay in use. ${line}${more}`;
}

/** Read at the start; told again on each change of the file. */
export async function loadSettingsFile(): Promise<void> {
  const { path, check } = await bridge.settingsFile();
  useSettingsFile.setState({ path, check });
  const notice = noticeOf(check);
  if (notice) useWindow.getState().notify(notice);
  for (const note of check.notes ?? []) useWindow.getState().notify(note);
}

export function settingsFileChanged(check: SettingsFileCheck): void {
  const before = useSettingsFile.getState().check;
  useSettingsFile.setState({ check });
  const notice = noticeOf(check);
  // Said once for each new problem, not again for every save of the same mistake.
  if (notice && notice !== (before && noticeOf(before))) useWindow.getState().notify(notice);
}

/** Opens settings.jsonc in a tab of this window, to read and edit. */
export function openSettingsFile(): void {
  void attempt(openFile(knowSettingsFile(), "keep"));
}

/** No folder of the project holds it, so no listing brings it into the library: this does. */
export function knowSettingsFile(): string {
  const id = fileId(SETTINGS_FILE_ADDRESS);
  useLibrary.setState((s) =>
    s.files[id] ? {} : { files: { ...s.files, [id]: { id, name: SETTINGS_FILE_ADDRESS.relPath, ext: "jsonc", path: SETTINGS_FILE_ADDRESS.relPath, folderId: SETTINGS_FILE_ADDRESS.folderId, size: 0 } } },
  );
  return id;
}

/** On the Settings page: the file every setting is kept in, and what is wrong in it. */
export function SettingsFileButton() {
  const path = useSettingsFile((s) => s.path);
  const problem = useSettingsFile((s) => problemLine(s.check));
  const unread = useSettingsFile((s) => s.check?.ok === false);
  return (
    <div className="flex flex-col gap-1">
      <Button variant="outline" size="sm" className="h-7 w-full justify-start text-xs" title={path} onClick={openSettingsFile}>
        <FileCog className="size-3.5" />
        Open settings file
      </Button>
      {problem && (
        <p className={unread ? "text-destructive text-[11px]" : "text-muted-foreground text-[11px]"} data-settings-problem>
          {problem}
        </p>
      )}
    </div>
  );
}

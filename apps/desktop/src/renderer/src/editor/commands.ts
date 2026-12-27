import { AUTO_SAVE, EDITOR_RANGES, useSettings, WHITESPACE, type EditorSettings } from "@/app/settings";
import type { TreeTarget } from "@/app/host/treeFiles";
import { useLibrary } from "@/app/store";
import type { PaneSide } from "../../../shared/contract";
import type { Command } from "../commands";
import type { ListPage } from "../palette";
import { boxOf } from "../sideView";
import { activeSide, focusSide, openBeside, setTogether, useSplit } from "../split";
import { useFileTree } from "../tree/fileTree";
import { openFile } from "../tabActions";
import { useWindow } from "../windowState";
import { compareFiles, compareWithDisk, focusedCompareFile } from "./compare";
import { diskTextOf, docOf, isUnsaved, openDoc, revert, save, shownTextOf, useDocs } from "./docs";
import { editorOf, showLineNext } from "./editors";
import { goneWithText, isEditing, opensAsText, setEditing } from "./editing";
import { pageTopLine, showLineWhenDrawn } from "./place";
import { editorTopLine } from "./previewSync";

/**
 * The editor's commands: ⌘E between reading and editing at the same place,
 * edit with preview, save, save all, revert, compare, and the editor's
 * settings. The top bar button, the sidebar, the palette and the command
 * line all run these.
 */

const lib = useLibrary.getState;
const notify = (text: string) => useWindow.getState().notify(text);
const activeId = (): string | null => lib().activeFileId;
/** A file's tab, not a page or a compare tab (settings.jsonc is a file). */
function hasFile(): boolean {
  const id = activeId();
  return id !== null && lib().files[id] !== undefined;
}
/** The file ⌘S, revert and compare act on: the active one, or on a compare tab the side typed in last. */
const textId = (): string | null => focusedCompareFile() ?? (hasFile() ? activeId() : null);

/** The text the page of this file is drawn from now. */
function pageText(id: string): string {
  const s = lib();
  return shownTextOf(id) ?? (s.liveSourceId === id ? s.liveSource : null) ?? diskTextOf(id) ?? "";
}

/** Reading to editing, or back, on one side, keeping the place in view. */
export function setEditingAtPlace(id: string, side: PaneSide, on: boolean): void {
  if (isEditing(id, side) === on) return;
  if (!on && opensAsText(id)) return notify("This kind of file only shows as text.");
  if (!on && goneWithText(lib().files, useDocs.getState().unsaved, id)) return notify("This file is not on disk any more, so only your unsaved text shows. Save to make it again.");
  if (on) {
    const box = boxOf(side);
    const line = box ? pageTopLine(box, pageText(id)) : null;
    if (line !== null) showLineNext(side, id, line);
    setEditing(id, side, true);
    return;
  }
  const editor = editorOf(side);
  const line = editor && editor.getModel() ? editorTopLine(editor) : null;
  setEditing(id, side, false);
  if (line !== null) showLineWhenDrawn(() => boxOf(side), id, line, () => pageText(id));
}

export function toggleEdit(id = activeId()): void {
  if (!id) return;
  const side = activeSide();
  setEditingAtPlace(id, side, !isEditing(id, side));
}

/** The text on this side, its page on the other, scrolling together. */
export async function editWithPreview(id = activeId()): Promise<void> {
  if (!id) return;
  const side = activeSide();
  setEditingAtPlace(id, side, true);
  const { split } = useSplit.getState();
  const otherShows = split && (split.other.active ? `${split.other.active.folderId}:${split.other.active.relPath}` === id : false);
  if (!otherShows) await openBeside(id);
  const other: PaneSide = side === "left" ? "right" : "left";
  setEditing(id, other, false);
  setTogether(true);
  focusSide(side);
}

/** Shows a file (from the sidebar, say) on the active side, and edits it. */
export async function editFile(id: string): Promise<void> {
  if (activeId() !== id) await openFile(id, "keep");
  setEditingAtPlace(id, activeSide(), true);
}

/** Shows a file on the active side, edited, with its page on the other side. */
export async function editFileWithPreview(id: string): Promise<void> {
  if (activeId() !== id) await openFile(id, "keep");
  await editWithPreview(id);
}

/** Compares a file with the one chosen with Select for Compare: that one on the left. */
export function compareWithSelected(id: string): void {
  const other = selectedForCompare();
  if (other && other !== id) void compareFiles(other, id);
}

/** Saves the file; false when it did not (a conflict, read only, a failure). */
export async function saveFile(id: string): Promise<boolean> {
  if (!isUnsaved(id) && !docOf(id)?.conflict) return true;
  await openDoc(id);
  const result = await save(id);
  if (result === "conflict") notify("Not saved: the file changed on disk. The bar above the text says what you can do.");
  return result === "saved" || (result === "nothing" && !isUnsaved(id));
}

export async function saveAll(): Promise<{ saved: string[]; failed: string[] }> {
  const saved: string[] = [];
  const failed: string[] = [];
  for (const id of [...useDocs.getState().unsaved]) ((await saveFile(id)) ? saved : failed).push(id);
  return { saved, failed };
}

const canSave = (): boolean => {
  const id = textId();
  return id !== null && (isUnsaved(id) || (docOf(id)?.conflict ?? false));
};

/** Remembers a file as the left side of the next compare, and says what comes next. */
export function selectForCompare(target: TreeTarget): void {
  useFileTree.setState({ compareWith: target });
  const name = target.path.split("/").pop()!;
  notify(`"${name}" is chosen. Now right-click another file and choose Compare with "${name}": it opens in a tab.`);
}

/** The file chosen with Select for Compare, as an id. */
export function selectedForCompare(): string | null {
  const target = useFileTree.getState().compareWith;
  return target ? `${target.folderId}:${target.path}` : null;
}

function setEditor<K extends keyof EditorSettings>(key: K, value: EditorSettings[K]): void {
  const settings = useSettings.getState().settings;
  void useSettings.getState().patch({ editor: { ...settings.editor, [key]: value } });
}

function choicePage<K extends keyof EditorSettings>(placeholder: string, key: K, values: readonly { value: EditorSettings[K]; title: string }[]): ListPage {
  return {
    placeholder,
    load: () =>
      values.map(({ value, title }) => {
        const current = useSettings.getState().settings.editor[key] === value;
        return { id: String(value), title, mark: current ? "current" : undefined, preselect: current, run: () => setEditor(key, value) };
      }),
  };
}

const numbers = (range: { min: number; max: number; step: number }, unit = ""): { value: number; title: string }[] => {
  const out: { value: number; title: string }[] = [];
  for (let v = range.min; v <= range.max; v += range.step) out.push({ value: v, title: `${v}${unit}` });
  return out;
};

const WHITESPACE_TITLES: Record<(typeof WHITESPACE)[number], string> = { none: "None", selection: "In the selection", all: "All" };
const AUTO_SAVE_TITLES: Record<(typeof AUTO_SAVE)[number], string> = { off: "Off", pause: "After a pause in typing", leave: "When you leave the file" };
const editorSetting = () => useSettings.getState().settings.editor;

export const EDITOR_COMMANDS: Command[] = [
  {
    id: "edit",
    title: () => {
      const id = activeId();
      return id && isEditing(id, activeSide()) ? "Read the file" : "Edit the file";
    },
    group: "File",
    keywords: ["edit", "write", "change", "source", "text", "read"],
    codes: ["Mod+KeyE"],
    whileTyping: true,
    when: () => hasFile() && !opensAsText(activeId()!),
    run: () => toggleEdit(),
  },
  {
    id: "edit-with-preview",
    title: "Edit with preview",
    group: "File",
    keywords: ["edit", "live", "preview", "side by side", "split"],
    codes: ["Mod+Shift+KeyE"],
    whileTyping: true,
    when: () => hasFile() && !opensAsText(activeId()!),
    run: () => void editWithPreview(),
  },
  {
    id: "save",
    title: "Save",
    group: "File",
    keywords: ["write", "store"],
    codes: ["Mod+KeyS"],
    whileTyping: true,
    when: canSave,
    run: () => void saveFile(textId()!),
  },
  {
    id: "save-all",
    title: "Save all",
    group: "File",
    keywords: ["write", "store", "every"],
    codes: ["Mod+Alt+KeyS"],
    whileTyping: true,
    when: () => useDocs.getState().unsaved.size > 0,
    run: async () => {
      const { failed } = await saveAll();
      if (failed.length) notify(`${failed.length} file${failed.length === 1 ? " was" : "s were"} not saved. The bar above each one's text says why.`);
    },
  },
  {
    id: "revert",
    title: "Revert file",
    group: "File",
    keywords: ["undo", "discard", "drop changes", "go back", "disk"],
    when: () => textId() !== null && isUnsaved(textId()!),
    run: () => void revert(textId()!),
  },
  {
    id: "compare-with-disk",
    title: "Compare with the saved file",
    group: "File",
    keywords: ["diff", "changes", "unsaved", "disk"],
    when: () => textId() !== null && isUnsaved(textId()!),
    run: () => void compareWithDisk(textId()!),
  },
  {
    id: "compare-select",
    title: "Select for compare",
    group: "File",
    keywords: ["diff", "pick"],
    when: hasFile,
    run: () => {
      const file = lib().files[activeId()!];
      if (file) selectForCompare({ kind: "file", folderId: file.folderId ?? "", path: file.path });
    },
  },
  {
    id: "compare-with-selected",
    title: () => {
      const other = selectedForCompare();
      const name = other ? lib().files[other]?.name : undefined;
      return name ? `Compare with "${name}"` : "Compare with selected";
    },
    group: "File",
    keywords: ["diff", "two files"],
    when: () => hasFile() && selectedForCompare() !== null && selectedForCompare() !== activeId(),
    run: () => compareWithSelected(activeId()!),
  },
  {
    id: "editor-text-size",
    title: "Editor text size…",
    group: "Appearance",
    keywords: ["font", "editor", "zoom"],
    page: () => choicePage("Editor text size…", "fontSize", numbers(EDITOR_RANGES.fontSize, " px")),
  },
  {
    id: "editor-word-wrap",
    title: () => (editorSetting().wordWrap ? "Editor: stop wrapping lines" : "Editor: wrap long lines"),
    group: "Appearance",
    keywords: ["word wrap", "editor", "lines"],
    run: () => setEditor("wordWrap", !editorSetting().wordWrap),
  },
  {
    id: "editor-minimap",
    title: () => (editorSetting().minimap ? "Editor: hide the minimap" : "Editor: show the minimap"),
    group: "Appearance",
    keywords: ["minimap", "editor", "overview"],
    run: () => setEditor("minimap", !editorSetting().minimap),
  },
  {
    id: "editor-whitespace",
    title: "Editor: show spaces and tabs…",
    group: "Appearance",
    keywords: ["whitespace", "invisible", "editor"],
    page: () => choicePage("Show spaces and tabs…", "whitespace", WHITESPACE.map((value) => ({ value, title: WHITESPACE_TITLES[value] }))),
  },
  {
    id: "editor-tab-size",
    title: "Editor tab size…",
    group: "Appearance",
    keywords: ["indent", "spaces", "editor"],
    page: () => choicePage("Editor tab size…", "tabSize", numbers(EDITOR_RANGES.tabSize)),
  },
  {
    id: "editor-auto-save",
    title: "Auto save…",
    group: "Appearance",
    keywords: ["save", "editor", "automatic"],
    page: () => choicePage("Auto save…", "autoSave", AUTO_SAVE.map((value) => ({ value, title: AUTO_SAVE_TITLES[value] }))),
  },
];

import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLibrary } from "@/app/store";
import { fileId } from "../../src/shared/contract";
import type { DiskVersion, EditCall, SavedFiles, TextForEdit, UnsavedText } from "../../src/shared/requests/edit";
import { bridge } from "../../src/renderer/src/bridge";
// Before history, which the window's requests load in this order.
import "../../src/renderer/src/commands";
import { canLeave, useQuestion, type Answer } from "../../src/renderer/src/editor/closeGuard";
import { saveFile, toggleEdit } from "../../src/renderer/src/editor/commands";
import { isEditing } from "../../src/renderer/src/editor/editing";
import { applySnapshots } from "../../src/renderer/src/library";
import { editRequests } from "../../src/renderer/src/requests/edit";
import { activeSide } from "../../src/renderer/src/split";

// Text typed before a crash or a quit, when the file changed on disk before the
// app came back: it is never dropped, and a save never goes over the newer text.

vi.mock("../../src/renderer/src/editor/monaco/load", () => {
  const createModel = (start: string) => {
    let text = start;
    let version = 1;
    return {
      getValue: () => text,
      getAlternativeVersionId: () => version,
      getFullModelRange: () => null,
      setEOL() {},
      pushStackElement() {},
      pushEditOperations: (_: unknown, [{ text: next }]: { text: string }[]) => void ((text = next!), version++),
      onDidChangeContent: () => ({ dispose() {} }),
      dispose() {},
    };
  };
  const monaco = { editor: { createModel, EndOfLineSequence: { LF: 0 } }, Uri: { from: (u: unknown) => u }, languages: { getLanguages: () => [] } };
  return { loadMonaco: async () => monaco, monacoNow: () => monaco };
});

const { closeDoc, discard, diskGone, docOf, isUnsaved, loadBackups, modelOf, openDoc, revert, save } = await import("../../src/renderer/src/editor/docs");

const file = { folderId: "f1", relPath: "a.md" };
const id = fileId(file);
const place = { ...file, path: "/docs/a.md" } as unknown as UnsavedText["file"];
const versionOf = (text: string): DiskVersion => ({ hash: `hash of ${text}`, size: text.length, mtimeMs: 1 }) as DiskVersion;

/** null: no file on disk. */
let disk: { text: string; mixed?: boolean; readOnly?: string } | null;
let kept: UnsavedText | null;

const read = (): TextForEdit => {
  if (!disk) throw new Error(`No file at ${place.path}`);
  return {
  file: place,
  text: disk.readOnly ? "" : disk.text,
  version: versionOf(disk.text),
  format: { bom: false, eol: "\n", mixed: disk.mixed ?? false },
  ...(disk.readOnly && { readOnly: disk.readOnly }),
  };
};

beforeEach(async () => {
  if (modelOf(id)) {
    await discard(id);
    closeDoc(id);
  }
  useLibrary.setState({ files: { [id]: { id, name: "a.md", path: "a.md", folderId: "f1" } } as never, openTabs: [], activeFileId: null });
  bridge.edit = vi.fn(async (call: EditCall) => {
    if (call.cmd === "read") return read();
    if (call.cmd === "unsaved-list") return kept ? [kept] : [];
    if (call.cmd === "unsaved-set") return (kept = { file: place, text: call.text, version: call.version, savedAt: 1 }), null;
    if (call.cmd === "unsaved-delete") return (kept = null);
    if (call.cmd === "save") {
      // As main does it: only over the text it was typed on, and a new file only where none is.
      const now = disk && { text: disk.text, version: versionOf(disk.text) };
      if (call.version === null ? now !== null : call.version.hash !== now?.version.hash) return { kind: "conflict", file: place, disk: now };
      disk = { text: call.text };
      return { kind: "saved", file: place, version: versionOf(call.text) };
    }
    throw new Error(call.cmd);
  }) as typeof bridge.edit;
  kept = { file: place, text: "MINE", version: versionOf("BEFORE"), savedAt: 1 };
});

async function start(now: typeof disk): Promise<void> {
  disk = now;
  await loadBackups();
  await openDoc(id);
}

describe("text kept from before the window started", () => {
  it("a save does not go over a text that came to the disk meanwhile", async () => {
    await start({ text: "THEIRS" });
    expect(modelOf(id)!.getValue()).toBe("MINE");
    expect(docOf(id)!.disk).toBe("changed");
    expect(await save(id)).toBe("conflict");
    expect(disk!.text).toBe("THEIRS");
    expect(kept!.text).toBe("MINE");
    // "Keep mine" is the one way over it.
    expect(await save(id, true)).toBe("saved");
    expect(disk!.text).toBe("MINE");
  });

  it("text kept without a known version asks too", async () => {
    kept = { ...kept!, version: null };
    await start({ text: "THEIRS" });
    expect(await save(id)).toBe("conflict");
    expect(disk!.text).toBe("THEIRS");
  });

  it("saves when the disk still has the text it was typed on", async () => {
    await start({ text: "BEFORE" });
    expect(await save(id)).toBe("saved");
    expect(disk!.text).toBe("MINE");
  });

  for (const [why, now] of [
    ["has two kinds of line ends", { text: "THEIRS", mixed: true }],
    ["is not UTF-8 any more", { text: "THEIRS", readOnly: "Not UTF-8 text." }],
    ["is the same but reads only", { text: "BEFORE", mixed: true }],
  ] as const)
    it(`stays when the file ${why}`, async () => {
      await start({ ...now });
      expect(modelOf(id)!.getValue()).toBe("MINE");
      expect(isUnsaved(id)).toBe(true);
      expect(kept?.text).toBe("MINE");
      expect(await save(id)).not.toBe("saved");
      expect(disk!.text).toBe(now.text);
      // Only the disk's text, chosen by hand, takes it away; then the file reads only.
      await revert(id);
      expect(isUnsaved(id)).toBe(false);
      expect(docOf(id)!.readOnly).not.toBeNull();
    });
});

// The file went while the window was closed (deleted, renamed or moved): the
// same as when it goes while the window is open. Its text shows with the bar,
// a save makes it again but never over a file that came back, and a close with
// Save never closes when nothing was written. Renames are not guessed.
describe("text kept for a file that went while the window was closed", () => {
  const folder = { folderId: "f1", path: "/docs", label: "docs" };
  /** The project's folder, without a.md. */
  function folderWithout(): void {
    applySnapshots([{ folder: { id: folder.folderId, path: folder.path, label: folder.label, source: { kind: "local" } }, missing: false, files: [] }], { all: true });
  }
  /** Answers the next close question with this choice. */
  function answerWith(choice: Answer): void {
    const stop = useQuestion.subscribe(({ question }) => {
      if (!question) return;
      stop();
      question.answer(choice);
    });
  }

  it("shows the typed text as gone, and a save makes the file again", async () => {
    await start(null);
    expect(modelOf(id)!.getValue()).toBe("MINE");
    expect(docOf(id)!.disk).toBe("gone");
    expect(isUnsaved(id)).toBe(true);
    expect(await saveFile(id)).toBe(true);
    expect(disk!.text).toBe("MINE");
    expect(isUnsaved(id)).toBe(false);
    expect(kept).toBeNull();
  });

  it("never saves over a file that came back: that is a conflict", async () => {
    await start(null);
    disk = { text: "THEIRS" };
    expect(await saveFile(id)).toBe(false);
    expect(disk.text).toBe("THEIRS");
    expect(docOf(id)!.conflict).toBe(true);
    expect(kept!.text).toBe("MINE");
  });

  it("closing with Save writes the file, and never closes when nothing was written", async () => {
    await start(null);
    disk = { text: "THEIRS" };
    answerWith("save");
    expect(await canLeave([id], "close")).toBe(false);
    expect(disk.text).toBe("THEIRS");
    expect(isUnsaved(id)).toBe(true);
    // It goes again, as the watcher tells.
    disk = null;
    diskGone(id);
    answerWith("save");
    expect(await canLeave([id], "close")).toBe(true);
    expect(disk!.text).toBe("MINE");
  });

  it("Don't Save drops the text", async () => {
    await start(null);
    answerWith("discard");
    expect(await canLeave([id], "close")).toBe(true);
    expect(isUnsaved(id)).toBe(false);
    expect(kept).toBeNull();
    expect(disk).toBeNull();
  });

  it("the tab shows the text, not the page of a missing file", async () => {
    useLibrary.setState({ files: { [id]: { id, name: "a.md", ext: "md", path: "a.md", folderId: "f1", missing: true } } as never });
    disk = null;
    await loadBackups();
    expect(isEditing(id, activeSide())).toBe(true);
    // Reading is not offered: there is no page to read.
    toggleEdit(id);
    expect(isEditing(id, activeSide())).toBe(true);
  });

  it("with no tab it is still reachable: file save, file edit and file compare", async () => {
    folderWithout();
    disk = null;
    await loadBackups();
    expect(useLibrary.getState().files[id]).toBeUndefined();
    await expect(editRequests["edit.compare"]({ ask: "edit.compare", file, with: null })).rejects.toThrow(/not on disk any more.*unsaved text is kept/);
    await editRequests["edit.open"]({ ask: "edit.open", file, on: true, preview: false });
    expect(useLibrary.getState().activeFileId).toBe(id);
    expect(useLibrary.getState().files[id]?.missing).toBe(true);
    expect(isEditing(id, activeSide())).toBe(true);
    const saved = (await editRequests["edit.save"]({ ask: "edit.save", file: null })) as SavedFiles;
    expect(saved.saved.map((f) => f.relPath)).toEqual(["a.md"]);
    expect(disk!.text).toBe("MINE");
  });

  it("saves with no tab and no library entry at all, from where it was kept", async () => {
    useLibrary.setState({ files: {} });
    disk = null;
    await loadBackups();
    answerWith("save");
    expect(await canLeave([id], "window")).toBe(true);
    expect(disk!.text).toBe("MINE");
  });
});

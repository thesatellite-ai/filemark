import type { FileAddress } from "./contract";

/**
 * Changes to the tabs of one group. The window applies them to what it shows,
 * the main process to a group whose window is closed, so both behave the same.
 */
export type TabOp =
  | { kind: "show"; file: FileAddress }
  | { kind: "step"; step: 1 | -1 }
  | { kind: "close"; file: FileAddress }
  /** Keeps one tab and the pinned ones; null keeps the shown one. */
  | { kind: "close-others"; file: FileAddress | null }
  /** Pinned tabs stay. */
  | { kind: "close-all" }
  /** Closes the tabs right of this one, but not pinned ones. */
  | { kind: "close-right"; file: FileAddress }
  /** Position counts from 1. */
  | { kind: "move"; file: FileAddress; position: number }
  /** Adds the tab at the end without showing it. */
  | { kind: "add"; file: FileAddress }
  /** Pinned tabs stay at the left, in the order they were pinned. */
  | { kind: "pin"; file: FileAddress; pinned: boolean }
  /** Shows the file in the preview tab, which the next preview replaces. A
   *  file that is a tab already is just shown. */
  | { kind: "preview"; file: FileAddress }
  /** The preview tab stays open as a normal tab. */
  | { kind: "keep"; file: FileAddress };

export interface Tabs {
  tabs: FileAddress[];
  active: FileAddress | null;
  /** Always the first tabs, in this order. */
  pinned: FileAddress[];
  /** The one tab that the next preview replaces. Never pinned. */
  preview: FileAddress | null;
}

export const sameAddress = (a: FileAddress | null | undefined, b: FileAddress | null | undefined): boolean =>
  !!a && !!b && a.folderId === b.folderId && a.relPath === b.relPath;

const has = (list: FileAddress[], file: FileAddress | null): boolean => list.some((t) => sameAddress(t, file));

/** Pinned and preview only name open tabs, and pinned ones come first. Kept
 *  so in every change, whoever made it. */
export function tidyTabs({ tabs, active, pinned, preview }: Tabs): Tabs {
  const pins = pinned.filter((p, i) => has(tabs, p) && !has(pinned.slice(0, i), p));
  return {
    tabs: [...pins, ...tabs.filter((t) => !has(pins, t))],
    active: has(tabs, active) ? active : null,
    pinned: pins,
    preview: preview && has(tabs, preview) && !has(pins, preview) ? preview : null,
  };
}

/** Thrown when the change makes no sense for these tabs. */
export class TabOpError extends Error {}

/** The tabs after the change. The input is not changed. */
export function applyTabOp(before: Tabs, op: TabOp): Tabs {
  const { tabs, active, pinned, preview } = tidyTabs(before);
  const at = (file: FileAddress): number => tabs.findIndex((t) => sameAddress(t, file));
  const need = (file: FileAddress): number => {
    const index = at(file);
    if (index === -1) throw new TabOpError("This file is not open in the group.");
    return index;
  };
  const isPinned = (file: FileAddress | null): boolean => has(pinned, file);
  const keepOnly = (keep: (t: FileAddress, i: number) => boolean, shown: FileAddress | null): Tabs => {
    const rest = tabs.filter((t, i) => isPinned(t) || keep(t, i));
    return tidyTabs({ tabs: rest, active: has(rest, shown) ? shown : (rest[0] ?? null), pinned, preview });
  };
  switch (op.kind) {
    case "show":
      return { tabs, active: tabs[need(op.file)]!, pinned, preview };
    case "step": {
      if (tabs.length === 0) throw new TabOpError("The group has no tabs.");
      const from = active ? at(active) : -1;
      return { tabs, active: tabs[(from + op.step + tabs.length) % tabs.length]!, pinned, preview };
    }
    case "close": {
      const index = need(op.file);
      const rest = tabs.filter((_, i) => i !== index);
      // Like closing a tab with the mouse: the one to the right, else the left.
      const next = sameAddress(active, op.file) ? (rest[index] ?? rest[index - 1] ?? null) : active;
      return tidyTabs({ tabs: rest, active: next, pinned, preview });
    }
    case "close-others": {
      const keep = op.file ?? active;
      if (keep) need(keep);
      return keepOnly((t) => sameAddress(t, keep), keep ?? active);
    }
    case "close-all":
      return keepOnly(() => false, active);
    case "close-right": {
      const index = need(op.file);
      return keepOnly((_, i) => i <= index, has(tabs.slice(0, index + 1), active) ? active : op.file);
    }
    case "move": {
      // A pinned tab moves among the pinned ones, any other after them.
      const [first, last] = isPinned(op.file) ? [1, pinned.length] : [pinned.length + 1, tabs.length];
      if (!Number.isInteger(op.position) || op.position < 1 || op.position > tabs.length) {
        throw new TabOpError(`The position must be 1 to ${tabs.length}.`);
      }
      const index = need(op.file);
      const rest = tabs.filter((_, i) => i !== index);
      rest.splice(Math.min(Math.max(op.position, first), last) - 1, 0, tabs[index]!);
      const pins = rest.filter((t) => isPinned(t));
      return { tabs: rest, active, pinned: pins, preview };
    }
    case "add":
      return at(op.file) === -1 ? { tabs: [...tabs, op.file], active: active ?? op.file, pinned, preview } : { tabs, active, pinned, preview };
    case "pin": {
      need(op.file);
      const pins = op.pinned ? (isPinned(op.file) ? pinned : [...pinned, op.file]) : pinned.filter((p) => !sameAddress(p, op.file));
      // Unpinned, it goes right after the pinned ones.
      return tidyTabs({ tabs, active, pinned: pins, preview: sameAddress(preview, op.file) ? null : preview });
    }
    case "preview": {
      if (at(op.file) !== -1) return { tabs, active: tabs[at(op.file)]!, pinned, preview };
      const old = preview ? at(preview) : -1;
      const next = old === -1 ? [...tabs, op.file] : tabs.map((t, i) => (i === old ? op.file : t));
      return { tabs: next, active: op.file, pinned, preview: op.file };
    }
    case "keep":
      need(op.file);
      return { tabs, active, pinned, preview: sameAddress(preview, op.file) ? null : preview };
  }
}

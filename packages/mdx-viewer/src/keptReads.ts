import { OPEN_FILES_EVENT } from "@filemark/core";

/**
 * The finished reads of the long documents shown last (SectionedBody), so a
 * tab shown again, or the rendered view after the raw one, is drawn at once
 * instead of read again. At most READS_KEPT of them and READ_CHARS_KEPT
 * characters of text in all: one read of a 5 MB file holds about 60 MB of
 * memory (BIG_FILES.md, "Kept reads"). A read whose file is no longer open in
 * a tab is dropped when the host says so (OPEN_FILES_EVENT).
 */
interface KeptRead {
  text: string;
  /** The reading options besides the text (lines, tags, glossary). */
  how: string;
  /** The file's id, when the host names it. */
  owner: string | undefined;
  read: unknown;
}

export const READS_KEPT = 4;
export const READ_CHARS_KEPT = 16_000_000;
const reads: KeptRead[] = [];
let listening = false;

/** The kept read of this very text, read this way; it becomes the newest. */
export function keptRead<R>(text: string, how: string): R | null {
  const i = reads.findIndex((r) => r.how === how && r.text === text);
  if (i < 0) return null;
  const [kept] = reads.splice(i, 1);
  reads.push(kept!);
  return kept!.read as R;
}

/** Keeps a finished read as the newest; the oldest go past the limits, but
 *  the newest stays however long its text is. */
export function keepRead(text: string, how: string, owner: string | undefined, read: unknown): void {
  const i = reads.findIndex((r) => r.how === how && r.text === text);
  if (i >= 0) reads.splice(i, 1);
  reads.push({ text, how, owner, read });
  let chars = reads.reduce((n, r) => n + r.text.length, 0);
  while (reads.length > 1 && (reads.length > READS_KEPT || chars > READ_CHARS_KEPT)) chars -= reads.shift()!.text.length;
  if (!listening && typeof window !== "undefined") {
    listening = true;
    window.addEventListener(OPEN_FILES_EVENT, (e) => forgetClosed((e as CustomEvent<string[]>).detail));
  }
}

/** Drops the reads of files not in `open` (reads with no owner stay). */
export function forgetClosed(open: readonly string[]): void {
  const still = new Set(open);
  for (let j = reads.length - 1; j >= 0; j--) {
    const owner = reads[j]!.owner;
    if (owner !== undefined && !still.has(owner)) reads.splice(j, 1);
  }
}

/** For tests: the texts kept, oldest first. */
export const keptTexts = (): string[] => reads.map((r) => r.text);

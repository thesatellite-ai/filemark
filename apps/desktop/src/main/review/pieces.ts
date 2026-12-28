import { createHash } from "node:crypto";
import { applyPatch, diffArrays, structuredPatch } from "diff";
import { documentAnchors } from "../../../../../packages/mdx-viewer/src/fileLinks";
import type { ChangePiece } from "../../shared/requests/review";

/**
 * Texts cut into pieces, and pieces put into texts. Lines are what is between
 * "\n"s, so a text is always exactly its lines joined again: a "\r" stays
 * part of its line, and a BOM part of the first.
 */

/** Past this many differing lines the comparison stops and the rest is one piece. */
const MAX_EDITS = 3000;
/** Lines around an undone piece that must still read the same. */
const CONTEXT = 3;

/** A piece with its places as line indexes, from 0. */
interface Cut {
  oldAt: number;
  at: number;
  before: string[];
  after: string[];
}

const linesOf = (text: string): string[] => text.split("\n");

/** A line as a person reads it: no BOM or "\r" at its end, and a "\r" inside shown as a sign. */
const shown = (line: string, i: number): string => (i === 0 ? line.replace(/^\uFEFF/, "") : line).replace(/\r$/, "").replace(/\r/g, "\u240D");

function cuts(a: readonly string[], b: readonly string[]): Cut[] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const left = a.slice(start, a.length - end);
  const right = b.slice(start, b.length - end);
  if (!left.length && !right.length) return [];
  const parts = left.length && right.length ? diffArrays(left, right, { maxEditLength: MAX_EDITS }) : undefined;
  if (!parts) return [{ oldAt: start, at: start, before: left, after: right }];
  const out: Cut[] = [];
  let oldAt = start;
  let at = start;
  let open: Cut | null = null;
  for (const part of parts) {
    if (!part.added && !part.removed) {
      open = null;
      oldAt += part.value.length;
      at += part.value.length;
      continue;
    }
    if (!open) out.push((open = { oldAt, at, before: [], after: [] }));
    if (part.removed) {
      open.before.push(...part.value);
      oldAt += part.value.length;
    } else {
      open.after.push(...part.value);
      at += part.value.length;
    }
  }
  return out;
}

const key = (parts: unknown): string => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 8);

/** The pieces of a change, and the cuts they stand for, in the same order. */
function cutPieces(before: string, after: string): { cut: Cut; piece: ChangePiece }[] {
  const a = linesOf(before);
  const b = linesOf(after);
  const found = cuts(a, b);
  if (!found.length) return [];
  const headings = documentAnchors(after).filter((x) => x.level > 0);
  const names = new Map<string, number>();
  return found.map((cut) => {
    // The lines around a piece are the same in both texts, so its name stays
    // when a neighbour is decided, and equal edits elsewhere get other names.
    const name = key([b[cut.at - 1] ?? null, cut.before, cut.after, b[cut.at + cut.after.length] ?? null]);
    const n = (names.get(name) ?? 0) + 1;
    names.set(name, n);
    let heading = "";
    for (const h of headings) if (h.line <= cut.at + 1) heading = (b[h.line - 1] ?? "").replace(/^\s{0,3}#{1,6}\s+|\s+#+\s*$/g, "").trim();
    return { cut, piece: { id: n === 1 ? name : `${name}-${n}`, heading, line: Math.min(cut.at + 1, b.length), oldLine: cut.oldAt + 1, before: cut.before.map((l, i) => shown(l, cut.oldAt + i)), after: cut.after.map((l, i) => shown(l, cut.at + i)) } };
  });
}

export const piecesOf = (before: string, after: string): ChangePiece[] => cutPieces(before, after).map((p) => p.piece);

export interface Taken {
  /** The text with the chosen pieces settled. */
  text: string;
  done: ChangePiece[];
  missing: string[];
}

/** Settles pieces (all when `ids` is empty): accept works on the text before, reject on the text now. */
export function settlePieces(before: string, after: string, ids: readonly string[], action: "accept" | "reject"): Taken {
  const all = cutPieces(before, after);
  const chosen = ids.length ? all.filter((p) => ids.includes(p.piece.id)) : all;
  const lines = linesOf(action === "accept" ? before : after);
  for (const { cut } of [...chosen].reverse()) {
    if (action === "accept") lines.splice(cut.oldAt, cut.before.length, ...cut.after);
    else lines.splice(cut.at, cut.after.length, ...cut.before);
  }
  return { text: lines.join("\n"), done: chosen.map((p) => p.piece), missing: ids.filter((id) => !all.some((p) => p.piece.id === id)) };
}

/**
 * The text before, after the user saved in Filemark: their own edit is no
 * change to look at, so it goes into it too. Where they typed inside a piece
 * that still waits, the piece stays, with what they typed.
 */
export function withOwnEdit(before: string, was: string, saved: string): string {
  if (before === was) return saved;
  const waiting = cuts(linesOf(before), linesOf(was));
  const lines = linesOf(before);
  let shift = 0;
  let i = 0;
  const own: { at: number; cut: Cut }[] = [];
  for (const cut of cuts(linesOf(was), linesOf(saved))) {
    const from = cut.oldAt;
    const to = from + cut.before.length;
    while (i < waiting.length && waiting[i]!.at + waiting[i]!.after.length < from) {
      shift += waiting[i]!.before.length - waiting[i]!.after.length;
      i++;
    }
    const next = waiting[i];
    if (next && next.at <= to) continue;
    own.push({ at: from + shift, cut });
  }
  for (const { at, cut } of own.reverse()) lines.splice(at, cut.before.length, ...cut.after);
  return lines.join("\n");
}

/** `now` with the step from `to` back to `from` taken, or null when its lines have changed since. */
export function stepBack(now: string, from: string, to: string): string | null {
  if (now === to) return from;
  // A line break at the end is a line here, so the patch never argues about it.
  const patch = structuredPatch("a", "b", `${to}\n`, `${from}\n`, "", "", { context: CONTEXT });
  const text = applyPatch(`${now}\n`, patch, { fuzzFactor: 0 });
  return text === false ? null : text.slice(0, -1);
}

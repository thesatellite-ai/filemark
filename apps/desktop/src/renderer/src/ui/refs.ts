import { RequestError } from "../requests/handlers";

/**
 * Short names for elements ("kd12"), kept while the element lives. Main gives
 * the prefix and the number, so a name is never used again: an old one finds
 * nothing instead of something else.
 */
const byRef = new Map<string, WeakRef<Element>>();
const refs = new WeakMap<Element, string>();
/** What each element was called when the reader last saw it. A list that uses
 *  its rows again for other items gives itself away here. */
const seen = new Map<string, string>();

const NO_REF = "no ref yet";

let prefix = "";
let next = 1;
/** New names are given only while main counts them; two windows would else use the same one. */
let counted = false;

export function numberFrom(from: { prefix: string; next: number }): void {
  counted = true;
  prefix = from.prefix;
  next = Math.max(from.next, 1);
  for (const [ref, el] of byRef) {
    if (el.deref()) continue;
    byRef.delete(ref);
    seen.delete(ref);
  }
}

/** Ends what `numberFrom` began: main takes the count back. */
export function nextNumber(): number {
  counted = false;
  return next;
}

export function refOf(el: Element): string {
  let ref = refs.get(el);
  if (!ref) {
    if (!counted) return NO_REF;
    ref = `${prefix}${next++}`;
    refs.set(el, ref);
    byRef.set(ref, new WeakRef(el));
  }
  return ref;
}

export const sawAs = (ref: string, label: string): void => void seen.set(ref, label);
export const lastSeen = (ref: string): string | undefined => seen.get(ref);

/** The element, or null when it left the page. */
export function lookUp(ref: string): Element | null {
  const el = byRef.get(ref)?.deref();
  return el?.isConnected ? el : null;
}

export function find(ref: string): Element {
  const el = lookUp(ref);
  if (el) return el;
  const was = seen.get(ref);
  throw new RequestError("not_found", `${ref}${was ? ` (${was})` : ""} is not in the window any more. Take a new snapshot: filemark ui snapshot`);
}

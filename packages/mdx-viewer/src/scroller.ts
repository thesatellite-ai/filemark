/** The box a long document scrolls in, and what of the window it shows. */

export function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (p === document.documentElement) break;
    if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return p;
  }
  // No box of its own: the page itself scrolls (the VS Code preview). Without
  // this, keeping the place, staying at the end and waiting for a jump to
  // land were all off there (BIG_FILES.md, Findings).
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

/** The part of the window the scroll box shows. The page's own scroller
 *  (`<html>`) reports the whole page as its rectangle, not the window. */
export function frameOf(scroller: HTMLElement): { top: number; bottom: number } {
  if (scroller === document.scrollingElement) return { top: 0, bottom: window.innerHeight };
  const r = scroller.getBoundingClientRect();
  return { top: r.top, bottom: r.bottom };
}

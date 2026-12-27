/**
 * Fonts that came with the page (KaTeX, Mona Sans) are not installed on the
 * reader's computer, so a saved SVG has to carry them. Fonts of the system
 * are left to the system.
 */
export interface FontUse {
  family: string;
  weight: string;
  style: string;
}

interface FontFaceRule {
  family: string;
  weight: string;
  style: string;
  range: string;
  src: string;
}

const unquote = (name: string): string => name.trim().replace(/^["']|["']$/g, "");

/** Names only a browser knows. */
const SYSTEM_NAMES = /^(system-ui|-apple-system|BlinkMacSystemFont|ui-(sans-serif|serif|monospace|rounded))$/i;

/**
 * How a font is written on an element of the SVG. Apple's own renderer (sips,
 * and apps that use it) reads the first name of the attribute alone, and draws
 * a name it does not know without its weight: bold text turned regular. So the
 * attribute starts with a font every computer has, and `style`, which it does
 * not read, holds the real list for programs that do.
 */
export function fontAttributes(family: string, fromPage: (name: string) => boolean = () => false): { "font-family": string; style?: string } {
  const names = family.split(",").map(unquote);
  if (!SYSTEM_NAMES.test(names[0]!) && !fromPage(names[0]!)) return { "font-family": family };
  const like = names.some((n) => /mono|courier|menlo|consolas/i.test(n)) ? "Menlo, Consolas, monospace" : names.some((n) => /^(ui-)?serif$/i.test(n)) ? "Times New Roman, serif" : "Helvetica, Arial, sans-serif";
  return { "font-family": like, style: `font-family:${family}` };
}

/** Whether a font came with the page, so other programs don't know it. */
export function isPageFont(name: string): boolean {
  for (const face of document.fonts) if (unquote(face.family) === name) return true;
  return false;
}

function collect(rules: CSSRuleList, base: string, out: FontFaceRule[]): void {
  for (const rule of rules) {
    if (rule instanceof CSSFontFaceRule) {
      const read = (name: string): string => rule.style.getPropertyValue(name);
      // The first address is the best format; data: links hold no quotes or brackets.
      const url = /url\((?:"([^"]*)"|'([^']*)'|([^)]*))\)/.exec(read("src"));
      const src = url?.[1] ?? url?.[2] ?? url?.[3];
      if (!src) continue;
      out.push({
        family: unquote(read("font-family")),
        weight: read("font-weight") || "400",
        style: read("font-style") || "normal",
        range: read("unicode-range"),
        src: new URL(src, base).href,
      });
    } else if (rule instanceof CSSImportRule) {
      if (rule.styleSheet) collectSheet(rule.styleSheet, out);
    } else if ("cssRules" in rule) {
      collect(rule.cssRules as CSSRuleList, base, out);
    }
  }
}

function collectSheet(sheet: CSSStyleSheet, out: FontFaceRule[]): void {
  try {
    collect(sheet.cssRules, sheet.href ?? document.baseURI, out);
  } catch {
    /* a stylesheet of another site can't be read */
  }
}

const weightNumber = (weight: string): number => (weight === "bold" ? 700 : weight === "normal" ? 400 : Number(weight) || 400);

/** How far a face is from the wanted weight; a variable font covers a range. */
function distance(face: FontFaceRule, weight: number): number {
  const [from, to = from] = face.weight.split(/\s+/).map(weightNumber) as [number, number?];
  return weight < from ? from - weight : weight > to! ? weight - to! : 0;
}

const files = new Map<string, Promise<string>>();

/** A file as a data: link. */
export async function asDataUrl(url: string, load: (url: string) => Promise<Blob> = fetchBlob): Promise<string> {
  if (url.startsWith("data:")) return url;
  const blob = await load(url);
  return new Promise((done, fail) => {
    const reader = new FileReader();
    reader.onload = () => done(String(reader.result));
    reader.onerror = () => fail(reader.error ?? new Error("Could not read the file."));
    reader.readAsDataURL(blob);
  });
}

async function fetchBlob(url: string): Promise<Blob> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}

/** `@font-face` rules for the used fonts the page brought along. */
export async function fontCss(uses: Iterable<FontUse>): Promise<string> {
  const known: FontFaceRule[] = [];
  for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) collectSheet(sheet, known);
  const loaded = new Set<string>();
  document.fonts.forEach((face) => face.status === "loaded" && loaded.add(`${unquote(face.family)}|${face.weight}|${face.style}`));

  const needed = new Set<FontFaceRule>();
  for (const use of uses) {
    for (const name of use.family.split(",").map(unquote)) {
      const faces = known.filter((f) => f.family === name && loaded.has(`${f.family}|${f.weight}|${f.style}`));
      if (!faces.length) continue;
      const styled = faces.filter((f) => f.style === use.style);
      const from = styled.length ? styled : faces;
      const weight = weightNumber(use.weight);
      const nearest = Math.min(...from.map((f) => distance(f, weight)));
      for (const face of from) if (distance(face, weight) === nearest) needed.add(face);
      break;
    }
  }

  const css = await Promise.all(
    [...needed].map(async (face) => {
      let file = files.get(face.src);
      if (!file) files.set(face.src, (file = asDataUrl(face.src)));
      try {
        const range = face.range ? `unicode-range:${face.range};` : "";
        return `@font-face{font-family:"${face.family}";font-weight:${face.weight};font-style:${face.style};${range}src:url("${await file}")}`;
      } catch {
        files.delete(face.src);
        return ""; // the text is still there, in the next font of its list
      }
    }),
  );
  return css.join("");
}

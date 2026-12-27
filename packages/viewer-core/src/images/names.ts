const MAX_LENGTH = 80;
/** Not allowed in a file name on some system, or awkward in a path. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f/\\:*?"<>|#%&{}$!'`@+=~^,;()[\]]+/g;
/** Names Windows keeps for itself. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** A title as a file name without its ending: "Q3 plan: costs" → "q3-plan-costs". */
export function fileSlug(text: string): string {
  const slug = [...text.normalize("NFC").replace(UNSAFE, " ").trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/-{2,}/g, "-")]
    .slice(0, MAX_LENGTH)
    .join("")
    .replace(/^[-.]+|[-.]+$/g, "");
  return RESERVED.test(slug) ? `${slug}-image` : slug;
}

/** The name of a file from its address, without its ending: "img/Big%20Map.png?v=2" → "Big Map". */
export function nameFromAddress(src: string): string {
  if (/^(data|blob):/i.test(src)) return "";
  const path = src.split(/[?#]/)[0]!;
  let last = path.slice(path.lastIndexOf("/") + 1);
  try {
    last = decodeURIComponent(last);
  } catch {
    /* a lone % stays as it is */
  }
  // eslint-disable-next-line no-control-regex
  const name = last.replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[\u0000-\u001f/\\:*?"<>|]+/g, "-").replace(/^[-.\s]+|[-.\s]+$/g, "");
  const short = [...name].slice(0, MAX_LENGTH).join("");
  return RESERVED.test(short) ? `${short}-image` : short;
}

/** Gives each file a name of its own; "Map.png" and "map.png" are the same file on a Mac. */
export class UniqueNames {
  private readonly used = new Set<string>();

  take(base: string, ext: string): string {
    for (let n = 1; ; n++) {
      const name = `${n === 1 ? base : `${base}-${n}`}.${ext}`;
      const key = name.toLowerCase();
      if (this.used.has(key)) continue;
      this.used.add(key);
      return name;
    }
  }
}

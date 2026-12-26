import { LINKS } from "@/lib/links";
import { readFileContent } from "./fs";
import { getHost } from "./host";
import type { LibraryFile } from "./store";

// URLs over ~28KB exceed the browser's address-bar limit in some places.
export const URL_LIMIT = 28_000;

export type ShareResult = "copied" | "too-large" | "error";

/** Opens the file in the web playground and copies the link. The whole file
 *  travels inside the link. */
export async function openInPlayground(file: LibraryFile): Promise<ShareResult> {
  try {
    const content = await readFileContent(file);
    if (content == null) return "error";
    const url = await buildShareUrl(LINKS.playground, content);
    if (url.length > URL_LIMIT) return "too-large";
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      /* clipboard may be unavailable; tab still opens */
    }
    getHost().openExternal(url);
    return "copied";
  } catch {
    return "error";
  }
}

/**
 * Build a playground share URL for the given content, preferring gzip when
 * it actually shrinks the payload. Try both encodings and pick the shorter
 * URL, so tiny docs stay human-readable and big docs squeeze through.
 */
export async function buildShareUrl(
  base: string,
  content: string,
): Promise<string> {
  // base64 contains `+` `/` `=`, which a query string mangles (`+` decodes to
  // a space via URLSearchParams). encodeURIComponent percent-escapes them so
  // the payload survives `new URL(...).searchParams.get()` on the other side.
  const raw = btoa(encodeURIComponent(content));
  const rawUrl = `${base}?src=${encodeURIComponent(raw)}`;
  try {
    const stream = new Response(content).body!.pipeThrough(
      new CompressionStream("gzip"),
    );
    const buf = new Uint8Array(await new Response(stream).arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]!);
    const gz = btoa(bin);
    const gzUrl = `${base}?srcz=${encodeURIComponent(gz)}`;
    return gzUrl.length < rawUrl.length ? gzUrl : rawUrl;
  } catch {
    return rawUrl;
  }
}

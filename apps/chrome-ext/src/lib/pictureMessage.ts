/** Asks the service worker for a picture that the page the viewer sits in may
 *  not read: next to a local document, or on another site. */
export const READ_PICTURE = "fv:read-picture";

export type PictureReply = { dataUrl: string } | { error: string };

const BASE64_CHUNK = 0x8000;

/** Whether a page at `page` may have the picture at `url` read for it: a web
 *  page never gets a file of this computer. */
export function mayRead(url: unknown, page: string | undefined): url is string {
  if (typeof url !== "string" || !page) return false;
  if (/^https?:/i.test(url)) return true;
  return /^file:/i.test(url) && /^file:/i.test(page);
}

export async function readPictureFor(url: unknown, page: string | undefined): Promise<PictureReply> {
  if (!mayRead(url, page)) return { error: "not allowed" };
  try {
    const response = await fetch(url, { credentials: "omit" });
    const blob = await response.blob();
    // Pictures only, whatever the address says.
    const type = blob.type || (/^file:/i.test(url) && /\.svg$/i.test(new URL(url).pathname) ? "image/svg+xml" : "");
    if (!type.startsWith("image/")) return { error: "not a picture" };
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = "";
    for (let i = 0; i < bytes.length; i += BASE64_CHUNK) text += String.fromCharCode(...bytes.subarray(i, i + BASE64_CHUNK));
    return { dataUrl: `data:${type};base64,${btoa(text)}` };
  } catch (error) {
    return { error: String(error) };
  }
}

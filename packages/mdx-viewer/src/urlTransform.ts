/** How the viewer treats link and image addresses (react-markdown's
 *  urlTransform), apart from pipeline.ts so the reading worker has no React. */
import type { FileLinks } from "@filemark/core";
import { defaultUrlTransform, type UrlTransform } from "react-markdown";
import { keepsFileUrl, WIKILINK_PROPERTY } from "./fileLinks";

/** Default urlTransform strips data: URLs; allow our bundled base64 emoji
 *  images (remarkGithubEmoji) through. A host that follows file links also
 *  keeps those. */
export function urlTransformFor(fileLinks: FileLinks | undefined): UrlTransform {
  return (url, _key, node) =>
    url.startsWith("data:image/") ||
    (fileLinks && (keepsFileUrl(url) || node.properties?.[WIKILINK_PROPERTY] !== undefined))
      ? url
      : defaultUrlTransform(url);
}

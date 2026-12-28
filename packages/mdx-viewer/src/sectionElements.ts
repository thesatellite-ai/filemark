/**
 * Draws one section of a document read in the reading worker: the same last
 * step react-markdown takes on a whole document, so a section looks exactly
 * as it would inside the whole document.
 */
import type { ReactNode } from "react";
import { Fragment, jsx, jsxs } from "react/jsx-runtime";
import type { Components } from "react-markdown";
import { toJsxRuntime } from "hast-util-to-jsx-runtime";
import { urlAttributes } from "html-url-attributes";
import type { Element, Root, RootContent } from "hast";
import type { FileLinks } from "@filemark/core";
import { urlTransformFor } from "./urlTransform";
import { WIKILINK_PROPERTY } from "./fileLinks";

/** react-markdown's last step on a section: link addresses made safe, raw
 *  HTML left as text, and `[[Name]]` addresses made with the host's function. */
export function toElements(nodes: RootContent[], components: Components, fileLinks: FileLinks | undefined): ReactNode {
  const transform = urlTransformFor(fileLinks);
  const visit = (n: RootContent, parent: { children: RootContent[] }, i: number): void => {
    if (n.type === "raw") {
      parent.children[i] = { type: "text", value: n.value };
      return;
    }
    if (n.type !== "element") return;
    const el = n as Element;
    const target = el.properties?.[WIKILINK_PROPERTY];
    if (fileLinks && target !== undefined && el.tagName === "a") el.properties.href = fileLinks.wikilinkHref(String(target));
    for (const key in urlAttributes) {
      if (!Object.hasOwn(urlAttributes, key) || !Object.hasOwn(el.properties, key)) continue;
      const test = urlAttributes[key];
      if (test === null || test.includes(el.tagName)) el.properties[key] = transform(String(el.properties[key] || ""), key, el);
    }
    el.children.forEach((c, j) => visit(c as RootContent, el as { children: RootContent[] }, j));
  };
  const root: Root = { type: "root", children: nodes };
  root.children.forEach((c, i) => visit(c, root, i));
  return toJsxRuntime(root, { Fragment, components, ignoreInvalidStyle: true, jsx, jsxs, passKeys: true, passNode: true });
}


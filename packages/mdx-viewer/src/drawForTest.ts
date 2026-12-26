import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ThemeProvider } from "@filemark/core";
import { MDXViewer } from "./MDXViewer";

/** Tests only: draws a markdown document the way every host does and
 * returns the first HTML (before any effect runs). */
export function drawForTest(content: string): string {
  return renderToString(
    createElement(
      ThemeProvider,
      null,
      createElement(MDXViewer, {
        content,
        file: { id: "t.md", name: "t.md", ext: "md" },
      } as never)
    )
  );
}

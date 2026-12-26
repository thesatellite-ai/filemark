import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";
import { describe, expect, it } from "vitest";
import rehypeRawWhenNeeded from "./rehypeRawWhenNeeded";

const render = (content: string, raw: typeof rehypeRaw) =>
  renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], rehypePlugins: [raw], children: content }));
// White space between blocks shows nothing; the HTML parser moves some of it.
const blocks = (html: string) => html.replace(/>\s+</g, "><");

describe("rehype-raw only when the document has HTML", () => {
  it.each([
    ["inline tag", "Text with <kbd>Ctrl</kbd> keys."],
    ["comment", "Before\n\n<!-- hidden -->\n\nAfter"],
    ["block", "<details><summary>More</summary>\n\nInside **bold**\n\n</details>"],
    ["component", '<Callout type="note">Hi</Callout>'],
    ["in a table", "| a | b |\n|---|---|\n| <b>x</b> | y<br>z |"],
    ["in a list", "- one <em>two</em>\n- three"],
    ["entity", "A &amp; B &copy; 2026 &#x1F600;"],
    ["none", "# Title\n\nPlain *text*.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n- [ ] task\n\n```js\nlet a = 1 < 2;\n```"],
  ])("%s renders the same", (_name, doc) => {
    expect(blocks(render(doc, rehypeRawWhenNeeded))).toBe(blocks(render(doc, rehypeRaw)));
  });
});

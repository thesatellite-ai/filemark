/**
 * How the viewer reads Markdown: one list of plugins, used by the viewer
 * itself (react-markdown) and by the reading worker for long documents
 * (markdown.worker.ts), so both read a document exactly the same way.
 */
import type { FileLinks } from "@filemark/core";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkBreaks from "remark-breaks";
import remarkGemoji from "remark-gemoji";
import rehypeKatex from "rehype-katex";
import rehypeSlug from "rehype-slug";
import type { PluggableList } from "unified";
import { remarkGithubEmoji } from "./remarkGithubEmoji";
import rehypeRaw from "./rehypeRawWhenNeeded";
import rehypeUnclosedTags from "./rehypeUnclosedTags";
import remarkClosingTagLine from "./remarkClosingTagLine";
import { rehypeGlossary } from "./rehypeGlossary";
import { remarkCodeMeta } from "./remark-code-meta";
import { remarkSourceLine } from "./remarkSourceLine";
import { remarkAlerts } from "./remarkAlerts";
import { remarkTaskStates } from "./remarkTaskStates";
import { remarkWikilinks } from "./fileLinks";
import { rehypeFastChildIndex, remarkFastChildIndex } from "./fastChildIndex";

export interface PipelineOptions {
  /** Turns on `[[Name]]` links (see FileLinks). */
  fileLinks?: FileLinks;
  /** The viewer's own components (see componentTags). */
  ownTags: ReadonlySet<string>;
  /** Lines of front matter above the body. */
  lineOffset: number;
  /** Glossary terms of the whole document (see extractGlossaryTerms). */
  glossaryTerms: Map<string, string>;
}

/** The remark and rehype plugins, in order. */
export function markdownPlugins(o: PipelineOptions): { remarkPlugins: PluggableList; rehypePlugins: PluggableList } {
  return {
    // remarkSourceLine LAST so positions reflect the final mdast —
    // stamps data-line via hProperties (host notes read it).
    // `singleDollarTextMath: false` → a lone `$` is plain text, not
    // inline math. Currency ("$150k … $500k") is far more common in
    // docs than inline math and was being parsed as one big formula.
    // Real math still works with `$$…$$` (and ```math fences).
    // Wikilinks only when the host follows links itself; before
    // remark-breaks, which splits text at line ends.
    // A fast child index first, and again once rehype-raw has made the
    // tree anew: long documents read in time that grows with their size.
    remarkPlugins: [
      remarkFastChildIndex,
      remarkGfm,
      remarkAlerts,
      remarkTaskStates,
      ...(o.fileLinks ? [[remarkWikilinks, o.fileLinks] as [typeof remarkWikilinks, FileLinks]] : []),
      remarkGemoji,
      remarkGithubEmoji,
      [remarkMath, { singleDollarTextMath: false }],
      remarkBreaks,
      [remarkClosingTagLine, { components: o.ownTags }],
      remarkCodeMeta,
      remarkSourceLine,
    ],
    rehypePlugins: [
      rehypeRaw,
      // Right after rehype-raw: brings back text an unclosed tag took in.
      [rehypeUnclosedTags, { lineOffset: o.lineOffset, components: o.ownTags }],
      rehypeFastChildIndex,
      rehypeSlug,
      rehypeKatex,
      [rehypeGlossary, { terms: o.glossaryTerms }],
    ],
  };
}

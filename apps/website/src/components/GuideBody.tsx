// Renders one desktop guide (plain GitHub-flavoured markdown from docs/guides)
// with the docs typography. Links were already turned into site or GitHub links
// by rewriteGuideLinks, so they are plain anchors here.

import { GithubMarkdown } from "@filemark/mdx";
import { rewriteGuideLinks, type Guide } from "../lib/guides";

// Extra styles for what the docs pages do not use themselves: tables, code
// blocks (whose inner <code> must not get the inline-code chip) and rules.
const GUIDE_EXTRA = [
  "[&_table]:my-4 [&_table]:block [&_table]:w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:text-[14px]",
  "[&_th]:border [&_th]:border-border [&_th]:bg-muted [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-left [&_th]:font-semibold",
  "[&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-1.5 [&_td]:align-top",
  "[&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-md [&_pre]:border [&_pre]:border-border [&_pre]:bg-card [&_pre]:p-3 [&_pre]:text-[13px]",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_blockquote]:my-4 [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:text-muted-foreground",
  "[&_hr]:my-8 [&_hr]:border-border",
].join(" ");

export function GuideBody({ guide }: { guide: Guide }): React.ReactElement {
  return (
    <div className={GUIDE_EXTRA}>
      <GithubMarkdown
        content={rewriteGuideLinks(guide.body, import.meta.env.BASE_URL)}
        file={{ id: `guide:${guide.slug}`, name: `${guide.slug}.md`, ext: "md" }}
      />
    </div>
  );
}

import { ArrowLeft } from "lucide-react";
import { useEffect, useRef } from "react";
import { MDXViewer } from "@filemark/mdx";
import { getHost } from "@/app/host";
import { LINKS } from "@/lib/links";
import { guidePlace, type GuideId } from "../../shared/guideNames";
import { guideOf } from "../../shared/guides";
import { useWindow } from "./windowState";

/** The heading asked for last; `n` goes up for each request. */
export interface GuideAsk {
  name?: GuideId;
  heading?: string;
  n: number;
}

/** The repository's folder the guides are in, for links to other files of it. */
const ON_GITHUB = `${LINKS.github}/blob/main/docs/guides/`;

/** A link in a guide: to another guide or a heading here, else to its page on GitHub. */
function follow(href: string, scrollTo: (heading: string) => void): void {
  if (href.startsWith("#")) return scrollTo(href.slice(1));
  const place = guidePlace(href.replace(/^\.\//, "").replace(/\.md(?=#|$)/, ""));
  if (place) useWindow.getState().show({ kind: "guide", ...place });
  else getHost().openExternal(new URL(href, ON_GITHUB).href);
}

/** One guide, drawn like any document. Its text comes with the app. */
export function GuideView({ name, ask }: { name: GuideId; ask: GuideAsk }) {
  const ref = useRef<HTMLDivElement>(null);
  const scrollTo = (heading: string): void => ref.current?.querySelector(`#${CSS.escape(heading)}`)?.scrollIntoView({ block: "start" });
  const wanted = ask.name === name ? ask.heading : undefined;
  useEffect(() => {
    if (!wanted) return;
    scrollTo(wanted);
    // Code gets its colours a moment later, which can move the heading.
    const again = window.setTimeout(() => scrollTo(wanted), 250);
    return () => window.clearTimeout(again);
  }, [wanted, ask.n]);
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-page="guide" data-guide={name}>
      <div className="flex h-8 shrink-0 items-center border-b px-3 text-xs">
        <button type="button" onClick={() => useWindow.getState().show({ kind: "help", topic: "guides" })} className="text-muted-foreground hover:text-foreground flex items-center gap-1 rounded-sm">
          <ArrowLeft className="size-3.5" />
          All guides
        </button>
      </div>
      <div
        ref={ref}
        className="min-h-0 flex-1 overflow-y-auto"
        // Before the window's own link rules, which look for files of a project.
        onClick={(e) => {
          const href = (e.target as Element).closest("a[href]")?.getAttribute("href");
          if (!href || /^https?:/.test(href)) return;
          e.preventDefault();
          follow(href, scrollTo);
        }}
      >
        {/* The space around the text that a document has. */}
        <div className="px-6 pt-8 pb-16">
          <MDXViewer content={guideOf(name).body} file={{ id: `guide:${name}`, name: `${name}.md`, ext: "md" }} />
        </div>
      </div>
    </div>
  );
}

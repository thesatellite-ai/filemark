import { createFileRoute, Link } from "@tanstack/react-router";
import { DocsHeader, Note } from "../components/docs-ui";
import { docsHead, DOCS_PROSE } from "../lib/docs";
import { GUIDES } from "../lib/guides";
import { REPO_URL } from "../lib/links";

export const Route = createFileRoute("/docs/guides/")({
  head: () =>
    docsHead(
      "guides",
      "Desktop app guides",
      "How to use Filemark Desktop, the Mac app: projects, search, tabs, editing, links, tasks, GitHub folders, checks and the filemark command.",
    ),
  component: GuidesIndex,
});

function GuidesIndex(): React.ReactElement {
  return (
    <article className={DOCS_PROSE}>
      <DocsHeader
        kicker="Desktop app"
        title="Desktop app guides"
        intro="How to use Filemark Desktop, the Mac app, by mouse, key and command. The same guides are in the app under Help › Guides, and in the terminal with filemark guide list."
      />

      <Note tone="info" title="You build it yourself for now">
        The desktop app is not offered for download yet. To try it, build it
        from the source code; the steps are in the{" "}
        <a href={`${REPO_URL}#desktop-app-macos`} target="_blank" rel="noreferrer">
          README on GitHub
        </a>
        .
      </Note>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {GUIDES.map((g) => (
          <Link
            key={g.slug}
            to="/docs/guides/$slug"
            params={{ slug: g.slug }}
            className="group rounded-lg border border-border bg-card p-4 no-underline transition-colors hover:border-foreground/20 hover:bg-muted/40"
          >
            <div className="font-semibold text-foreground">{g.title}</div>
            {g.blurb && (
              <p className="mt-1 text-[13px] text-muted-foreground">{g.blurb}</p>
            )}
          </Link>
        ))}
      </div>

      <p className="mt-8">
        For the Chrome extension, start with{" "}
        <Link to="/docs/getting-started">Getting started</Link>.
      </p>
    </article>
  );
}

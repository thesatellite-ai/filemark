import { createFileRoute, notFound } from "@tanstack/react-router";
import { DocsHeader, NextPrev } from "../components/docs-ui";
import { GuideBody } from "../components/GuideBody";
import { docsHead, DOCS_PROSE } from "../lib/docs";
import { GUIDES, guideBySlug } from "../lib/guides";

export const Route = createFileRoute("/docs/guides/$slug")({
  loader: ({ params }) => {
    if (!guideBySlug(params.slug)) throw notFound();
  },
  head: ({ params }) => {
    const g = guideBySlug(params.slug);
    return docsHead(
      `guides/${params.slug}`,
      g ? `${g.title} · Desktop app` : "Guide",
      g?.blurb
        ? `Filemark Desktop guide: ${g.blurb}.`
        : "A guide to Filemark Desktop, the Mac app.",
    );
  },
  component: GuidePage,
});

function GuidePage(): React.ReactElement {
  const { slug } = Route.useParams();
  const guide = guideBySlug(slug)!;
  const i = GUIDES.indexOf(guide);
  const prev = GUIDES[i - 1];
  const next = GUIDES[i + 1];
  return (
    <article className={DOCS_PROSE}>
      <DocsHeader kicker="Desktop app guide" title={guide.title} intro={guide.blurb ? capitalize(guide.blurb) : undefined} />
      <GuideBody guide={guide} />
      <NextPrev
        prev={
          prev
            ? { to: `/docs/guides/${prev.slug}`, label: prev.title }
            : { to: "/docs/guides", label: "All guides" }
        }
        next={next ? { to: `/docs/guides/${next.slug}`, label: next.title } : undefined}
      />
    </article>
  );
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1) + ".";
}

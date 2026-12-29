import { createFileRoute } from "@tanstack/react-router";
import { pageScripts } from "../lib/schema";

const SITE = "https://khanakia.com/apps/filemark";

export const Route = createFileRoute("/changelog")({
  head: () => {
    const title = "Changelog — Filemark";
    const desc =
      "Every Filemark release, what changed, and why. Markdown viewer, JSON viewer, schema viewer, datagrid, kanban, and inject mode — all version-by-version.";
    const url = `${SITE}/changelog`;
    return {
      meta: [
        { title },
        { name: "description", content: desc },
        { property: "og:title", content: title },
        { property: "og:description", content: desc },
        { property: "og:url", content: url },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: desc },
      ],
      links: [{ rel: "canonical", href: url }],
      scripts: pageScripts({
        name: title,
        description: desc,
        url,
        crumbs: [
          { name: "Filemark", url: `${SITE}/` },
          { name: "Changelog", url },
        ],
      }),
    };
  },
  component: Changelog,
});

interface Release {
  version: string;
  date: string;
  tag?: string;
  notes: string[];
}

// Seeded from the commit history of github.com/thesatellite-ai/filemark.
// Update this array on every release; the long-term plan is to read
// from the repo's RELEASES.md (or GitHub API) at build time.
const RELEASES: Release[] = [
  {
    version: "0.1.24",
    date: "2026-12-29",
    tag: "Each file keeps its own view",
    notes: [
      "Rendered, raw and GitHub view now belong to the file. Before, it was one setting: switching one tab to raw source switched every other tab too.",
      "A file opens in the view you last gave it, also after a reload. A file you have not switched opens rendered. The old setting for all files is not carried over.",
      "In Filemark Desktop the same file can have another view on each side, and a renamed or moved file keeps its view.",
    ],
  },
  {
    version: "0.1.23",
    date: "2026-12-29",
    tag: "Same place in both views",
    notes: [
      "Fixed: a file left in the raw view came back at another place when the view was switched to rendered in another tab, and the other way round. It now comes back at the line you left",
      "Filemark Desktop has the same fix",
    ],
  },
  {
    version: "0.1.22",
    date: "2026-12-29",
    tag: "Raw view of large files",
    notes: [
      "Fixed: the raw source view of a large file froze the page, about 11 seconds at 10 MB. It now opens and scrolls smoothly, and find, select and copy still see the whole file",
      "Fixed: after a switch to another tab, the page could show the file before it for a moment. It now shows the new file, or an “Opening” sign",
      "Coming back to a tab puts you at the same line, also right after a jump to a heading",
      "The “Didn’t reopen” bar no longer shows when you reload while a large file is still being read",
      "In the raw view of a large file, italic text is not slanted, and lines over 16,000 characters have no colours",
      "Filemark Desktop has the same fixes",
    ],
  },
  {
    version: "0.1.21",
    date: "2026-12-28",
    tag: "Reload in a large file",
    notes: [
      "Fixed: after a reload far down in a very large Markdown file, the page stayed empty until the whole file was read. The text at your place now shows at once",
      "The same when you scroll down before a very large file is fully read",
      "The loading sign is near the top of the page, with a spinner, and is easy to see",
      "Filemark for VS Code 0.1.7 and Filemark Desktop have the same fix",
    ],
  },
  {
    version: "0.1.20",
    date: "2026-12-28",
    tag: "Very large files",
    notes: [
      "Markdown files of 0.5 MB and more show their first page at once and stay usable while the rest is read in the background. A small sign shows until the whole file is ready",
      "In a very large file, links to a heading, a jump to a line, notes, tasks and find reach every part, and coming back to a tab shows the place you were reading",
      "Switching between the raw and the rendered view keeps your place",
      "A task ticked in the file by another program shows as ticked in the open page",
      "Fixed: ticks made in two tabs of the same file could overwrite each other",
      "Fixed: a note on text that occurs several times jumped to the first copy instead of its own line",
      "Fixed: plain bullets lost their mark in a list that also has tasks",
      "Filemark for VS Code 0.1.6 has the same work on very large files, and the fixes for ticks and lists",
      "Filemark Desktop: rejecting a change puts back the exact bytes of the file, whatever its line endings; find, search, tasks and check read files up to 16 MB",
    ],
  },
  {
    version: "0.1.19",
    date: "2026-12-27",
    tag: "Tasks and file icons",
    notes: [
      "Fixed: some words of a task line, such as due:2026-12-20, were hidden on the page. Every word that is not a label now stays visible",
      "The ⚠ mark on a task shows only for a likely mistake, and says how to write it right",
      "Owners, tags and filters accept letters of every language",
      "Task filters understand estimates, such as estimate>2h",
      "Long documents with many lists and tasks open faster",
      "Files get coloured icons by type in the sidebar, tabs and quick open",
      "Filemark for VS Code 0.1.5: save diagrams, charts and pictures as SVG or PNG; GitHub alerts show as callouts; every task state gets its own checkbox; the new task filters; links to a heading, a folder or a picture in another file open; a code block can no longer freeze the preview",
      "Guides for Filemark Desktop, the Mac app, are on this site under Docs › Desktop app guides. The app is not offered for download yet; you build it from source",
    ],
  },
  {
    version: "0.1.18",
    date: "2026-12-27",
    tag: "Export images",
    notes: [
      "Every diagram and chart has an Export button: save it as SVG or PNG, or copy it as a PNG. Point at a picture to save it as it is",
      "Export all images, in the file's ⋯ menu, saves every diagram, chart and picture of a document in one zip",
      "Files that were open before Filemark was installed, updated or allowed to read files now show without a reload",
      "Fixed: pictures in an opened folder did not load when their path had encoded characters such as %20",
      "Fixed: on a busy computer, the first code block of a language could stay without colours",
      "Pie chart labels no longer cover the legend, and the title of the x axis stands above it",
      "Fixed: a mind map inside a folded section or a hidden tab could stay blank after you opened it",
      "Task filters: not in (…), text:\"two words\" and dates like +3d now work, and owner or tag matches a task that has several",
    ],
  },
  {
    version: "0.1.17",
    date: "2026-12-27",
    tag: "Drop several files",
    notes: [
      "Fixed: dropping two or more files at once opened only the first one. Each file now gets its own tab, and two files with the same name no longer mix up",
      "Tasks are collected from every file of a folder, and GitHub alerts such as > [!NOTE] show as callouts",
      "ER diagrams show relations that were missing before",
      "Code, diagrams and links use dark colours on the neon theme",
      "Libraries upgraded, among them Mermaid 12",
    ],
  },
  {
    version: "0.1.16",
    date: "2026-11-14",
    tag: "Never stuck on a frozen file",
    notes: [
      "Fixed: a markdown file with certain one-line Go code blocks could freeze the whole tab — code highlighting now runs in the background, and a block that takes too long simply shows as plain text",
      "If a file ever freezes Filemark, it is not reopened on the next start: a banner offers to open it anyway or close its tab",
      "A file that froze its own tab (a local or web .md / .json) opens as the raw file next time, with a 'Render anyway' button, so a restored browser session can't get stuck",
      "New Options → Recovery page: see every tab showing a Filemark document and close a frozen one, close the viewer's open tabs, clear the recent list, remove dropped files, or clear the whole library",
    ],
  },
  {
    version: "0.1.15",
    date: "2026-11-05",
    tag: "CSV fixes",
    notes: [
      "CSV / TSV links (on a website or a local file) open in the viewer again instead of a blank Filemark page",
      "Data grid column filters now stay pinned under the column titles while you scroll",
    ],
  },
  {
    version: "0.1.14",
    date: "2026-08-25",
    tag: "Diagrams & TOC",
    notes: [
      "Mermaid diagrams are readable in dark mode — light custom fills are deepened to a matching dark colour with readable labels",
      "The 'On this page' table of contents indents relative to the document's top-level heading, so docs that start with # nest correctly",
    ],
  },
  {
    version: "0.1.13",
    date: "2026-08-09",
    tag: "Reliability & embeds",
    notes: [
      "Fixed a crash when opening a file from a folder that had been moved, renamed, or deleted on disk — Filemark now recovers gracefully instead of showing an error overlay on open",
      "The browser tab title now shows the active file name instead of always reading 'Filemark'",
      "YouTube videos embedded in docs now play inside the extension — routed through a privacy-friendly helper page so YouTube receives a valid referrer (Vimeo and Loom already worked); pasted YouTube `<iframe>` embeds are handled too",
      "Tightened the chart mis-configuration error card so it no longer leaves a large empty area below the message",
      "Fixed a rare case where a `<details>` block rendered as an empty arrow with no label",
    ],
  },
  {
    version: "0.1.12",
    date: "2026-08-09",
    tag: "Code rendering polish",
    notes: [
      "Code blocks now paint fully highlighted right away — no more flash of plain text before the colours appear",
      "Fixed a faint 'selected' band that showed behind each line of code",
      "GitHub view mode fills the page edge-to-edge (no floating box) and uses GitHub's exact content font for a true-to-github look",
      "Same rendering fixes shipped to the Filemark VS Code extension (v0.1.1), which also added command-palette actions — open settings, zoom, toggle scroll-sync, reload — and a loading indicator when a preview opens",
    ],
  },
  {
    version: "0.1.11",
    date: "2026-08-05",
    tag: "Folders on top",
    notes: [
      "Sidebar now groups folders above files (like macOS Finder), sorted by name — no more folders scattered between your documents",
      "New 'Folders on top' toggle in Options → Sidebar if you'd rather keep the old mixed ordering",
    ],
  },
  {
    version: "0.1.10",
    date: "2026-07-03",
    tag: "JSON viewer & API detection",
    notes: [
      "JSON APIs now render even without a .json extension — Filemark detects them by their response type, so endpoints like /api/version open in the viewer",
      "New browser-native JSON defaults: a Classic theme (white background, bold keys, green strings), array indices hidden, and a clean bare view (no toolbar/chrome) — a Reset to defaults button restores them anytime",
      "Long string values now show in full by default (no more … truncation); you can still cap them from the options",
      "Bare view hides all the surrounding UI so a JSON file fills the window like a raw browser view",
    ],
  },
  {
    version: "0.1.9",
    date: "2026-07-27",
    tag: "Table tools & offline folders",
    notes: [
      "New: copy any Markdown table to your clipboard — paste straight into Google Sheets or Excel (columns land in the right cells), or grab it as CSV or Markdown",
      "New: expand any Markdown table to fullscreen for wide or long tables, then close with Esc",
      "Tables now highlight the row under your cursor so it's easy to track across many columns",
      "Fix: opening a folder no longer asks you to reconnect on every page reload — folder files are cached so they stay readable offline; reconnect is only needed to pick up on-disk changes",
      "Sidebar: nested files and folders are now clearly indented with guide lines, so you can see what belongs to what at a glance",
      "Sidebar: the whole file tree uses one consistent text size, and the per-folder root-path and filter inputs are tucked behind a toggle so they no longer eat space",
      "Data tables sized from a ```csv block now shrink to fit their rows instead of leaving a tall empty gap",
      "Default reading text size is now a touch smaller (14px) for a denser, more comfortable read — adjust it anytime from the theme menu",
    ],
  },
  {
    version: "0.1.8",
    date: "2026-07-02",
    tag: "GitHub preview",
    notes: [
      "New: GitHub preview mode — see any Markdown file exactly as it renders on GitHub (matching font, spacing, code blocks, lists, and column width). Toggle it from the toolbar (also available as a tab in the web playground)",
      "GitHub preview remembers its state — turn it on once and every file opens that way until you turn it off",
      "Fix: opening a local Markdown file no longer flashes the raw text first — you get a brief loader, then the rendered doc",
      "Under the hood: the GitHub-preview styles load only when you actually use the mode, so they add no weight otherwise",
    ],
  },
  {
    version: "0.1.7",
    date: "2026-06-29",
    tag: "stability & rendering",
    notes: [
      "Fix: code-heavy Markdown (large source files with syntax-highlighted blocks) no longer freezes the viewer while it renders",
      "Fix: docs that embed charts, datagrids, or status chips now render reliably without hydration glitches",
      "Fix: the changelog tab no longer reopens every time the extension is reloaded — it shows only on a real version update",
      "Under the hood: refreshed the rendering and build stack to the latest versions for speed and stability",
    ],
  },
  {
    version: "0.1.6",
    date: "2026-06-26",
    tag: "notes fix",
    notes: [
      "Fix: deleting a note (or Clear) now removes its highlight from the text immediately — highlights no longer linger after the note is gone",
    ],
  },
  {
    version: "0.1.5",
    date: "2026-06-24",
    tag: "revisions, notes & responsive",
    notes: [
      "Revision history panel is now drag-resizable — pull its left edge to widen or narrow it (the width is remembered)",
      "Snapshot now reliably pins a checkpoint every time you click it, even when the content hasn't changed",
      "AI review notes: highlights now survive multi-line / cross-block selections, and clicking a note jumps back to the exact passage",
      "Auto-update: on a new version Filemark opens the changelog and applies the update immediately",
      "Responsive: the app toolbar and the options page now adapt cleanly to narrow windows",
      "Fix: the file tree renders correctly when a Markdown file is opened directly via file://",
      "Fix: large currency amounts like $150k…$500k are no longer mistaken for math",
    ],
  },
  {
    version: "0.1.4",
    date: "2026-06-20",
    tag: "emoji, polish & fixes",
    notes: [
      "Emoji shortcodes now render — :smile: → 😄 and the full GitHub set, including custom ones (bowtie, octocat…) bundled locally",
      "Markdown polish: links are blue + underlined, tidier blockquotes, smaller footnotes, consistent list spacing",
      "JSON viewer: the panel background now matches the theme — no mismatched frame around the tree",
      "Toolbar: quick links to the website and to report an issue, plus the version shown next to the Filemark logo",
      "Refreshed welcome page with current formats and an Author-with-AI section",
      "Fix: no more console error on sandboxed pages (raw GitHub / gist)",
      "Fix: remote pages that merely end in .json but are actually HTML (e.g. a GitHub blob) are no longer hijacked into a blank viewer",
      "Fix: \"Open in playground\" now points at the live site and shares large docs correctly",
    ],
  },
  {
    version: "0.1.3",
    date: "2026-06-19",
    tag: "onboarding + store polish",
    notes: [
      "First-run welcome page that guides you through the two optional permissions",
      "Toolbar badge + setup popup when a local or remote file needs a permission enabled — with one-click enable for remote rendering",
      "Setup button in the app toolbar to revisit the guide anytime",
      "Store listing: clearer name (Filemark: Markdown & Data Viewer) and a website link",
    ],
  },
  {
    version: "0.1.2",
    date: "2026-06-18",
    notes: [
      "Theme, font, and content width now persist across reloads in the injected file viewer (stored in chrome.storage so they stick on file:// and remote pages too)",
    ],
  },
  {
    version: "0.1.1",
    date: "2026-06-18",
    notes: [
      "Long inline code wraps instead of overflowing the page",
    ],
  },
  {
    version: "0.1.0",
    date: "2026-05-25",
    tag: "first public build",
    notes: [
      "Public site at khanakia.com/apps/filemark/",
      "Chrome Web Store listing in review",
      "Schema viewer falls back to highlighted source when a file can't be parsed",
      "First experiment with a desktop app in the repo (since replaced by a new one, which you build from source)",
    ],
  },
  {
    version: "0.0.19",
    date: "2026-05-08",
    notes: [
      "Reading mode (⇧F): hides sidebar + task panel, keeps top bar and tabs",
      "Per-slider reset on every theme control (size, line height, content width)",
      "Content-width slider range widened up to 2400px",
      "Code block: wrap/scroll toggle + icon toolbar buttons",
    ],
  },
  {
    version: "0.0.18",
    date: "2026-05-01",
    notes: [
      "Per-file scroll memory across reloads",
      "Output caches for shiki + mermaid keyed on file id",
      "Fix Define-glossary insertBefore crash via rehype plugin (no DOM mutation)",
      "Fix task-checkbox state cross-contamination on file switch",
    ],
  },
  {
    version: "0.0.16",
    date: "2026-04-24",
    notes: [
      "TopBar tooltips on every icon button",
      "TabStrip: hides native scrollbar, wheel-to-horizontal scroll",
      "Search palette: scoped search, @mention picker, persistence + focus",
      "Mermaid: sharper zoom, preserved across fullscreen, imperative pan",
    ],
  },
  {
    version: "0.0.14",
    date: "2026-04-16",
    notes: [
      "Layout-independent keyboard shortcuts + per-shortcut user remap",
      "Sidebar: rename folder with custom label",
      "Folder walker: blacklist noise dirs, not all dot-prefixed",
      "Share to playground — gzip URL encoding for large docs",
    ],
  },
  {
    version: "0.0.10",
    date: "2026-03-20",
    notes: [
      "Mobile responsive — playground + extension + TOC + tabs + Open Folder",
      "Resizable sidebar + truncate-with-ellipsis + per-row copy menu",
      "Pick up file changes after edit-and-save (loose handles + focus reread)",
      "Drag-to-reorder open tabs",
    ],
  },
];

function Changelog(): React.ReactElement {
  return (
    <main className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
      <div className="mb-10">
        <p className="text-xs uppercase tracking-wider text-muted-foreground">
          Release notes
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">
          Changelog
        </h1>
        <p className="mt-3 text-base text-muted-foreground">
          What shipped in each version. Full commit history lives on{" "}
          <a
            href="https://github.com/thesatellite-ai/filemark/commits/main"
            target="_blank"
            rel="noreferrer"
            className="underline underline-offset-2"
          >
            GitHub
          </a>
          .
        </p>
      </div>

      <div className="space-y-12">
        {RELEASES.map((r) => (
          <section key={r.version}>
            <div className="mb-3 flex items-baseline gap-3">
              <h2 className="font-mono text-lg font-semibold">v{r.version}</h2>
              <time className="text-xs tabular-nums text-muted-foreground">
                {r.date}
              </time>
              {r.tag && (
                <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] uppercase tracking-wider text-muted-foreground">
                  {r.tag}
                </span>
              )}
            </div>
            <ul className="space-y-2 border-l border-border pl-4 text-[14px] leading-relaxed text-foreground/90">
              {r.notes.map((n, i) => (
                <li key={i} className="relative">
                  <span className="absolute -left-[20px] top-2 size-1.5 rounded-full bg-muted-foreground/60" />
                  {n}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </main>
  );
}

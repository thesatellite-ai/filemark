# Changelog

All notable changes to the Filemark VS Code extension are documented here. This project adheres to [Semantic Versioning](https://semver.org/).

## 0.1.7 — 2026-12-28

### Changed

- **Loading sign** — while a very large file is read, the sign is near the top of the preview, with a spinner.

### Fixed

- **Empty preview in a very large file** — far down in a Markdown file of 0.5 MB or more, the preview stayed empty until the whole file was read. The text at that place now shows at once.

## 0.1.6 — 2026-12-28

### Changed

- **Very large files** — Markdown files of 0.5 MB and more show their first page at once and stay usable while the rest is read in the background. Links to a heading, the synchronised scrolling and task ticks reach every part of the file.
- **Ticks from outside** — a task ticked in the file shows as ticked in the open preview.

### Fixed

- Ticks made in two previews of the same file no longer overwrite each other.
- Plain bullets keep their mark in a list that also has tasks.

## 0.1.5 — 2026-12-27

### Added

- **Save diagrams, charts and pictures** — every diagram and chart (Mermaid, mind maps, charts, heatmaps, treemaps, timelines, database schemas) has an Export button: save it as SVG or PNG, or copy it as PNG. Point at a picture in the document to save it as it is. VS Code asks where to put the file. Before, charts showed an SVG button that did nothing in VS Code.
- **GitHub alerts** — `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` and `[!CAUTION]` show as coloured callouts, as on GitHub. Other types stay quotes.
- **Every task state** — tasks in progress `[/]`, blocked `[!]`, with a question `[?]` and cancelled `[-]` get their own checkbox instead of showing as text. Clicking one marks it done.
- **More task filters** in `<TaskList>`, `<Kanban>` and the other task views: `not in (...)`, `text:"two words"`, dates such as `due<=+3d`, estimates such as `estimate>2h`, and an owner or tag now matches a task that has several.

### Fixed

- **A code block can no longer freeze the preview** — certain one-line Go code blocks made the syntax highlighter's Go grammar backtrack for minutes, freezing the whole preview. Highlighting now runs in background workers with a time limit per block; a block that runs over shows as plain text and the rest of the document is unaffected.
- **Links to other files** — a link to a heading in another file (`plan.md#next-steps`) opens that file at the heading, names with spaces written as `%20` open, a link to a folder shows it in the Explorer, and pictures or PDFs open in VS Code's viewer for them. Before, these did nothing.
- **No hidden words in tasks** — words of a task line that are not labels, such as `due:2026-12-20`, stay visible. The ⚠ mark shows only for a likely mistake and says how to write it right. Owners and tags accept letters of every language.
- **Long documents** with many lists and tasks open faster.
- **Mind maps inside a folded section** draw when the section is opened, and chart labels no longer cover the legend.
- **`<Diff>`, `<Heatmap>` and `<Treemap>`** show again, JSON colours are readable in dark mode, wide pages no longer scroll sideways, and an unclosed HTML tag no longer swallows the rest of the document.
- **Diagrams** — the diagram library is upgraded (Mermaid 12). Diagrams keep their look, and ER diagrams show relations that were missing before.

## 0.1.4 — 2026-11-05

### Fixed

- **CSV / TSV grid: column filters stay visible while scrolling** — the per-column filter inputs scrolled away with the rows while the column titles stayed pinned, so filtering a long file meant scrolling back to the top. The title row and filter row now stick together at the top of the grid. (Shared `@filemark/datagrid` fix — also affects the Chrome extension + website.)
- **Chrome extension: remote and local CSV/TSV links open in the viewer again** — opening a `.csv` / `.tsv` URL (e.g. a file on a website, or a `file://` CSV) redirected to an empty Filemark page instead of showing the file, because the app cleared the file link from the address before reading it. The same fix covers local markdown opened through the extension and the toolbar's "Open in Filemark" action. (Chrome extension only — listed here until its release notes are published.)

## 0.1.3 — 2026-08-25

### Fixed

- **Mermaid diagrams look right in dark mode** — nodes given a custom fill (`style N fill:#…` or a `classDef`) rendered as washed-out, near-white boxes with unreadable label text in the dark preview: mermaid's dark theme forces label text light while the author's light pastel fills (tuned for a white page) stay pale. In dark mode each author light fill is now deepened to a saturated, same-hue version (pale green → forest green, pale amber → deep amber, pale pink → dark red) with a light label, so the color semantics read clearly on a dark canvas; light mode keeps the fills and just picks a contrasting label. Edge labels (the little text chips on the arrows) also lose their clunky gray background in dark mode — it now blends into the diagram card. (Shared `@filemark/mdx` fix — also affects the Chrome extension + website.)
- **Table of contents indentation** — the "On this page" TOC now indents each entry relative to the **shallowest heading in the document**, so a doc that uses `#` as a section heading correctly nests `##` / `###` beneath it. Previously the indent was anchored on `##`, so `#` and `##` shared the same level (no hierarchy). Docs that start at `##` are unchanged. (Shared `@filemark/mdx` fix — also affects the Chrome extension + website.)

## 0.1.2 — 2026-08-09

### Added

- **CSV / TSV preview** — `.csv` and `.tsv` files render in the Filemark preview as a sortable, filterable data grid (the same viewer the Chrome extension uses). Reachable from the editor title bar, the Explorer right-click menu, the command palette, and `Cmd/Ctrl+Shift+V`.
- **`filemark.enableCsv` setting** (default on) — turn CSV/TSV rendering off to keep those files in the plain text editor; the preview commands hide for CSV/TSV when it's off.

### Fixed

- **YouTube embeds now play in the preview** — YouTube refuses to run in a VS Code webview (Error 153 — a referrer restriction, not a per-video setting), so embeds are routed through a small https helper page that supplies a valid referrer. Vimeo and Loom were unaffected. Raw pasted `<iframe>` embeds are handled the same way.
- **Chart mis-configuration card** no longer stretches to the full chart height, leaving a large empty band below the message.

## 0.1.1 — 2026-08-09

### Added

- **Command palette** — `Filemark: Open Settings`, `Zoom In` / `Zoom Out` / `Reset Zoom`, `Toggle Scroll Sync`, `Reload Preview`, `Open Documentation`, and `Report an Issue`, all grouped under the Filemark category.
- **Boot loader** — a centered spinner shows the instant a preview opens, continuously from bundle-load through first render, so it's clear the preview is loading.

### Fixed

- **Open Preview to the Side now always works** — when a preview was already open, the command re-revealed it in place instead of moving it beside the editor. It now honors the requested column.
- **No per-line background band in code blocks** — the host's default `code` background was leaking onto highlighted lines; the shiki subtree is now fully transparent.
- **No plain-then-coloured flash** — code blocks paint highlighted on first frame when the grammar is warm; the plain fallback no longer shows a stray inline-code background.
- **GitHub preview mode** — seamless full-width canvas (no floating box), and the exact github.com body font stack (`Mona Sans VF`).

### Changed

- **Side-preview shortcut** is `Cmd/Ctrl+Alt+V` (the earlier `Cmd+K V` chord was unreliable).

## 0.1.0 — 2026-08-08

First release.

### Added

- **Live Markdown preview** — the full filemark renderer (callouts, charts, kanban, tasks, mermaid, math, and more) in a webview that updates as you type.
- **Open to the side** — `Cmd/Ctrl+Alt+V` (or the split icon) opens the preview beside the editor; `Cmd/Ctrl+Shift+V` opens it in the same pane.
- **Two-way scroll sync** — editor and preview follow each other, line-anchored to the block you're on. Toggle with `filemark.scrollSync`.
- **Double-click to jump** — double-click a preview block to move the editor's cursor to its source line.
- **Scroll memory** — the preview restores its scroll position per file.
- **Zoom** — `Cmd/Ctrl` `+` / `-` / `0` or the toolbar controls; persists across files.
- **GitHub preview mode** — toggle between the filemark render and a GitHub-flavored approximation; scroll sync and jump work in both.
- **Interactive tasks** — clicking a task checkbox in the preview edits the source file (`- [ ]` ↔ `- [x]`).
- **Open in browser** — open the current file as `file://…` in Chrome.
- **Workspace task tree** — an activity-bar view of every task across the workspace's Markdown files.
- **Native editor integration** — Outline / breadcrumbs / Go-to-Symbol, folding, `[[wikilink]]` navigation, and a status-bar reading-time / word-count / task-progress readout.
- **Appearance settings** — theme (incl. `auto`), font family, font size, line height, content width, and custom CSS, applied live.

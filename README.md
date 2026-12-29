# Filemark — The Best Markdown, MDX, JSON & Schema Viewer for Chrome and Mac

> The Chrome extension you wished existed. Drop in a `.md`, `.mdx`, `.json`, `.jsonc`, `.sql`, `.prisma`, or `.dbml` file and watch it render exactly how you want — beautifully, instantly, and 100% on your machine. No cloud. No account. No tracking. No bloat.

Every existing markdown viewer for Chrome is either abandoned, buggy, Manifest V2-only, or limited to raw text with a few bullet points. Filemark is built by people who read markdown and JSON every day — and got tired of every alternative.

This is the file reader Chrome should have shipped with.

**It is also a Mac app.** Filemark Desktop shows the same documents from your real folders, with one window per project, live updates, search, editing, reviews with your coding agent, and a `filemark` command to drive it from the terminal.

| Get it | |
| --- | --- |
| **Chrome extension** | [Add Filemark to Chrome](https://chromewebstore.google.com/detail/filemark/cidgogmffaflfghnebkfjbccfgbdjicm) |
| **Mac app** | [Download Filemark Desktop](https://github.com/thesatellite-ai/filemark/releases/tag/desktop-v0.1.3), then follow [the steps below](#get-the-mac-app) |
| **VS Code extension** | [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=khanakia.khanakia-filemark) or [Open VSX](https://open-vsx.org/extension/khanakia/filemark) |

![The Filemark desktop app showing a plan, with two folders in the sidebar and three open tabs](./docs/screenshots/desktop-window.png)

## Get the Mac app

You need a Mac with Apple Silicon and macOS 13 or newer.

1. Download the zip from the [Filemark Desktop release](https://github.com/thesatellite-ai/filemark/releases/tag/desktop-v0.1.3) and open it.
2. Drag **Filemark** to your Applications folder and open it.
3. macOS blocks it the first time, because the app is not registered with Apple. Open **System Settings › Privacy & Security**, scroll down and click **Open Anyway**. You do this once per version.
4. For the `filemark` command, run:

   ```bash
   mkdir -p ~/.local/bin
   ln -sfn /Applications/Filemark.app/Contents/Resources/bin/filemark ~/.local/bin/filemark
   filemark status
   ```

   If your shell does not find it, add `~/.local/bin` to your `PATH`.

To update, quit Filemark and put the new version in its place. What the app can do is under [Desktop app](#desktop-app-macos). You can also [build it from source](#build-it-from-source).

---

## Table of contents

- [Get the Mac app](#get-the-mac-app)
- [Why Filemark](#why-filemark)
- [What you can open](#what-you-can-open)
- [Features that other viewers can't touch](#features-that-other-viewers-cant-touch)
- [Install](#install)
- [Desktop app (macOS)](#desktop-app-macos)
- [AI skill — teach your coding agent filemark syntax](#ai-skill--teach-your-coding-agent-filemark-syntax)
- [Usage](#usage)
- [Custom components in markdown](#custom-components-in-markdown)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Options & customization](#options--customization)
- [How Filemark compares](#how-filemark-compares)
- [Build from source](#build-from-source)
- [Frequently asked questions](#frequently-asked-questions)
- [Roadmap](#roadmap)

---

## Why Filemark

Every markdown extension in the Chrome Web Store is stuck in 2018. Most of them:

- Can't render tables properly
- Silently drop task lists, math, or code blocks
- Have no search, no tabs, no library — every file is a one-off drag
- Haven't been updated since Manifest V2 (and will stop working soon)
- Bundle ads and trackers
- Break on anything that isn't `README.md`

Filemark was built because reading beautifully formatted documents locally should be a solved problem. It renders every edge case correctly, treats your files as a library instead of disposable drops, and ships a design that stays out of your way.

## What you can open

One extension. Nine formats. Every format with its own first-class renderer — not a fallback to highlighted text.

| Format | Extensions | What you get |
| --- | --- | --- |
| **Markdown** | `.md`, `.markdown` | Full GitHub-flavored rendering — tables, task lists, math, syntax-highlighted code, Mermaid diagrams, callouts, tabs, collapsibles, a table of contents, and persistent task checkboxes |
| **MDX** | `.mdx` | Markdown plus HTML-style components — Callouts, Tabs, Details, database diagrams — without any JavaScript evaluation trickery |
| **JSON** | `.json` | A real, interactive tree viewer — not a prettified blob. Collapse, expand, click-to-copy, nine themes, handles multi-megabyte files |
| **JSONC** | `.jsonc` | Like JSON but with comments and trailing commas. Parse errors pinpointed to the line and column |
| **CSV** | `.csv` | An interactive sortable + filterable grid with type inference, delimiter autodetect, and copy-as-CSV/MD/JSON — not a wall of comma-separated text |
| **TSV** | `.tsv` | Same engine as CSV, with tab as the default delimiter |
| **SQL** | `.sql` | Drop any Postgres, MySQL, SQLite, Supabase, CockroachDB, ClickHouse, BigQuery, Snowflake, or MariaDB schema — get an interactive ER diagram |
| **Prisma** | `.prisma` | Your Prisma schema, rendered as a live ER diagram. Models, enums, relations, indexes — all visible at a glance |
| **DBML** | `.dbml` | The clean schema DSL from dbdiagram.io — now right in your browser |

Every file can also be viewed in a syntax-highlighted raw source mode (toggle with **R**, for that file only) with soft-wrap and one-click copy.

## Features that other viewers can't touch

### Rendering that actually works

- **Real GitHub-flavored markdown** — tables, task lists, strikethrough, autolinks, footnotes, and everything else you'd expect on GitHub.com
- **Math** — both inline (`$E=mc^2$`) and block (`$$…$$`), with a typesetter that's as good as academic papers
- **Mermaid diagrams** — flowcharts, sequences, state machines, class diagrams, gantt charts, pies, mindmaps. With pan, zoom, and fullscreen
- **Export as images** — save any diagram or chart as a sharp PNG or a standalone SVG, copy it as a PNG, or save every diagram, chart and picture of a document at once from the **File actions** menu
- **Interactive database schema diagrams** — drop a SQL or Prisma file, get a zoomable ER diagram you can actually read
- **Syntax-highlighted code blocks** — thirty-plus languages with a theme that matches the rest of the UI
- **Custom components** — Callouts (five variants), Tabs, Collapsible details — all usable in your markdown with simple HTML-like syntax
- **YAML frontmatter** — rendered as a compact metadata card, not shown as raw text in the body
- **Task-list checkboxes that actually toggle and persist** — tick a box, reload, it's still ticked. Tasks in progress `[/]`, blocked `[!]`, with a question `[?]` and cancelled `[-]` get their own checkbox
- **GitHub alerts** — `> [!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` and `[!CAUTION]` show as callouts, as on GitHub

### A real library, not just a file dropper

- **Drag & drop anything** — one file, ten files, a whole folder with thousands of files, a folder dragged from Finder or Explorer
- **Open Folder** — pick a directory and Filemark walks it, builds a tree, and remembers permission so it auto-reconnects on reload
- **Tabs** — open multiple files, flip between them, reorder. Each tab has a stable URL you can share
- **Full-text search** — hit <kbd>⌘K</kbd>, find any string across every loaded file in under 100 ms
- **Per-folder filter** — every folder in the sidebar has its own inline filter so you can drill into 500-file folders without losing your place
- **Star & recents** — pin the files you live in. Recents keep their order so muscle memory works
- **Live file editing** — turn on auto-refresh and the rendered view updates every two seconds as you edit the file in your editor

### UI that respects your screen

- **Three themes** — light (default), dark, sepia — plus typography controls: serif vs. sans vs. mono, font size, line height, content width
- **Distraction-free fullscreen** — one keypress hides the sidebar and tab bar
- **Deep-linkable headings** — click any Table of Contents entry, grab the URL, and it reopens right there on the same line
- **Copy-pasteable state** — every open file has a URL. Paste it in Slack; the recipient opens the exact same view

### Privacy and performance you can audit

- **Your files never leave your machine** — there is no server. No telemetry. No analytics pixel. Not even a phone-home for updates
- **Local-first by default** — everything lives in your browser's own storage; settings sync through Chrome's own secure sync if you're signed in
- **Manifest V3-native** — built for Chrome's current extension platform, not the one that's being deprecated
- **Hardened against strict CSP** — honors the strictest content security policy Chrome enforces; no `unsafe-eval`, no remote scripts
- **Fast cold-start** — the viewer is open before other extensions finish loading

### Built to be configured, not to annoy

- **Options page** with sensible defaults and every knob exposed: theme, indent, collapse depth, font, shortcuts
- **Per-format disable** — don't want Filemark handling your `.json` files? Flip a toggle, Chrome's default kicks back in
- **Per-shortcut disable** — every keyboard shortcut individually togglable, plus a master off
- **Reset to defaults** — one click, no reinstall

## Install

### From the Chrome Web Store (recommended)

**[Add Filemark to Chrome →](https://chromewebstore.google.com/detail/filemark/cidgogmffaflfghnebkfjbccfgbdjicm)**

One click. Then, to render local files, open `chrome://extensions` → Filemark → **Details** → enable **Allow access to file URLs** (see below).

### From source

Prefer to build it yourself? Loading the unpacked extension takes 30 seconds:

1. Clone and build

   ```bash
   git clone https://github.com/thesatellite-ai/filemark.git
   cd filemark
   pnpm install
   pnpm build
   ```

2. Open [`chrome://extensions`](chrome://extensions)

3. Toggle **Developer mode** on (top-right corner)

4. Click **Load unpacked** and select the folder **`apps/chrome-ext/dist`**

5. The Filemark icon appears in your toolbar. Click it — you're in.

### Enable `file://` auto-render (required for local files)

To make Filemark take over when you navigate straight to a local file:

1. On [`chrome://extensions`](chrome://extensions), click **Details** on Filemark
2. Flip on **Allow access to file URLs**
3. Visit `file:///Users/you/notes/README.md` — it renders automatically, and the URL becomes shareable

> **This toggle is OFF by default and there is no way around it.** `file:///*` access lets any extension read every file on your disk, so Chrome (and Chromium-based browsers like Edge, Brave, Opera) force a manual, per-extension opt-in. No manifest key or permission prompt can pre-enable it. Filemark *declares* `file:///*` in its manifest, but you still have to flip the switch once.
>
> **Symptom if it's off:** a local `.md` opens but shows only bare content — no toolbar, sidebar, or tabs — and the console logs `Unsafe attempt to load URL file://… 'file:' URLs are treated as unique security origins`. Enabling **Allow access to file URLs** fixes it.
>
> After updating Filemark from the store, fully **quit and reopen** the browser so the new version actually runs — the version number can update before the running bundle does.

## Desktop app (macOS)

Filemark also runs as a Mac app, built from the same viewer as the extension. A browser hides where a file lives and asks for folder access again and again. The app works with your real folders, so it can keep each project in its own window and show every change as it happens.

- **One window per project.** A project is a name and any number of folders. Its tabs come back when you open it again.
- **Live files.** When a file changes on disk, the page updates by itself. New and deleted files show up in the sidebar.
- **A command for everything.** Press `⇧⌘P` and type what you want to do.
- **A `filemark` command** for the terminal, for scripts and for coding agents.
- **Made to work with agents.** An agent can ask you to review a file, and gets your notes with their line and quoted text. Its edits never wait for you: Filemark shows what changed since you last looked, and you can put any piece back. [More below](#review-with-an-agent).
- **Reading first, editing when you want.** A file always opens for reading. Press `⌘E` to edit it in the same tab, with the editor from VS Code. The sidebar makes, renames, moves, copies and deletes files like the one in VS Code. Nothing is overwritten by surprise, a deleted file goes to the Trash, and everything stays on your Mac.

### Build it from source

Most people can [download the app](#get-the-mac-app). To build it yourself, you need a Mac with Apple Silicon, Node 24.15+ (or 22.22+), pnpm 10+ (it fetches the version this project uses; if corepack starts pnpm for you, use corepack 0.37+), [Task](https://taskfile.dev) and `rsvg-convert`, which draws the app's icon (`brew install go-task librsvg`).

```bash
git clone https://github.com/thesatellite-ai/filemark.git
cd filemark
pnpm install
task desktop:install
```

This builds the app, copies it to `/Applications` and links the `filemark` command into `~/.local/bin`. Make sure that folder is in your `PATH`. To update later, pull the new code, quit Filemark and run `task desktop:install` again.

Without Task, run `pnpm -r --filter "./packages/*" build`, then `pnpm package` inside `apps/desktop`, and drag `apps/desktop/release/mac-arm64/Filemark.app` to your Applications folder.

### Use it

Press `⌘N`, give the project a name and drop your folders in. Folders are optional: you can add them later. Dropping a folder on the first window makes a project from it. You can also drop single files on a project from anywhere: they join it without the rest of their folder.

To read docs that are on GitHub, copy the link of a repository, a folder or a file and press `⌘V` in a project. Filemark gets only what the link points to, keeps it up to date when the project opens, and never overwrites a file you changed. Private repositories work with the accounts you are signed in with in `gh`, several at once, or with your git login. Filemark stores no token. The same from the terminal: `filemark folder add` with the link, then `filemark github update` to bring it up to date.

Right-click a file or folder in the sidebar to make, rename, move, copy or delete files, as in VS Code. Drag rows onto a folder to move them, with `⌥` to copy. When other documents link to a file you renamed or moved, Filemark lists those links and asks before it updates them.

Every diagram and chart has an **Export** button: save it as PNG or SVG, or copy it as a PNG. **File › Export all images as PNG…** saves every diagram, chart and picture of the document in a folder you choose.

![The command palette of the desktop app, listing project commands with their shortcuts](./docs/screenshots/desktop-commands.png)

| Action | Shortcut |
|---|---|
| Command palette | `⇧⌘P` |
| Search in this project | `⌘K` |
| New project | `⌘N` |
| Open a folder as a project | `⌘O` |
| Go to a file | `⌘P` |
| Switch project | `⌃R` |
| Show all projects | `⇧⌘O` |
| Close tab / reopen it | `⌘W` / `⇧⌘T` |
| Edit the file / read it again | `⌘E` |
| Save / save all | `⌘S` / `⌥⌘S` |
| Close the project window | `⇧⌘W` |
| Tasks panel | `⌘T` |
| Reload the window | `⌘R` |
| Settings | `⌘,` |
| Help, with every shortcut | `⌘/` |

Every feature has a short guide: the steps with the mouse, the command, an example and the limits. Read them [here on GitHub](./docs/guides/README.md), in the app under **Help › Guides**, or with `filemark guide list`.

### Review with an agent

- **A review is a request, not a stop sign.** The agent asks with one command and goes on working. The file shows up in **Needs you**, with its message. Select text to add notes, then press **Done** above the document. The agent reads the notes with their file, heading, line and quoted text, can answer them and mark them resolved.
- **Edits are never held back.** What an agent, or any other program, writes is on disk at once. Filemark keeps the text from before and shows each change since you last looked. **Accept** marks it as seen; **Reject** puts the old lines back, and never over newer text. Both can be undone. What you save in Filemark yourself does not count.
- **Needs you** is one list for all projects: reviews, and files changed since you read them. Only a small number shows; no window comes to the front.
- **Check documents** finds broken links, headings and pictures, diagrams that can't be drawn, and blocks that are written wrong.

```bash
filemark review request docs/plan.md --message "Is the order right?"
filemark review status r-4c1f0a --json   # the notes, at any time
filemark changes list                    # what changed since it was accepted
filemark changes list --rejected --json  # what was put back
filemark check docs                      # ends with 1 when something is broken
filemark needs list
```

The old text and the notes stay on your Mac, in Filemark's own folder. Old text is kept for 30 days at most, and files that are very large or binary are listed without it.

### The `filemark` command

```bash
filemark project add ~/code/garden ~/notes/garden --name "Garden planner"
filemark open docs/plan.md:40                      # open a file at a line
filemark open docs/plan.md --heading "Still to do" # or at a heading
filemark search "last frost" --project "Garden planner"
filemark folder add ~/photos/garden --project "Garden planner"
filemark folder add ~/Downloads/seeds.md --project "Garden planner"  # one file, not its folder
filemark folder add https://github.com/acme/guides/tree/main/docs --project "Garden planner"
filemark github update                             # bring folders from GitHub up to date
filemark project list
filemark export images docs/plan.md --out pictures # each diagram, chart and picture as a file
```

Reading commands never start the app: with it closed they read the stored files. Commands that show, open or change something start it when it isn't running. Add `--background` to leave your current window in front, and `--json` to get output a program can read. It ends with `0` when it worked, `1` when it failed and `2` when the command was typed wrong. `filemark --help` lists everything, and `filemark open --help` explains one command.

### Use the window from the command line

`filemark ui` does in the app what a person does with mouse and keys. A snapshot lists the window as text, with a short name for every control, and the other commands use those names:

```bash
filemark ui snapshot --project "Garden planner"   # what the window shows, as text
filemark ui click kd12 --right                    # click, double click, right click, drag, hover
filemark ui type kd15 "seeds.md" --submit         # fields and the text editor
filemark ui press cmd+s
filemark ui screenshot --out garden.png
```

It works while the window is covered, hidden or minimised. Nothing comes forward, and your mouse, keyboard and clipboard stay yours. Each answer says what was hit and what changed. When the app asks before it deletes something, the answer is Cancel unless you add `--yes`. It uses the same private connection as the other commands: no debugging port, and nothing on the network.

### Guides for agents

The `filemark` command carries short guides that teach a coding agent to use it, and they need no running app:

```bash
filemark skills list               # the guides, and when to use each
filemark skills get core           # start here: words, rules, which command for which job
filemark skills get cli            # every command, from the same text as --help
filemark skills get show-a-document
filemark skills get ask-for-review   # reviews, notes, changes and the check
```

They come from the installed app, so they always match its version. The same guides are inside the app as a plain skill folder, `Filemark.app/Contents/Resources/skills/filemark-desktop`, which you can link into your agent's skills folder. It is a different skill from the [document-writing skill](#ai-skill--teach-your-coding-agent-filemark-syntax) below: that one teaches how to write documents, this one how to drive the app.

## AI skill — teach your coding agent filemark syntax

Filemark ships an [AI skill](./skills/filemark/SKILL.md) — a single Markdown file that teaches Claude Code, Cursor, Codex, or any `SKILL.md`-aware agent how to author filemark-rendered docs: the two HTML-in-markdown survival rules, every custom component (`<Callout>`, `<Tabs>`, `<Details>`, `<Stats>`, `<ADR>`, `<Datagrid>`, `<Chart>`, `<Kanban>`, `<TaskList>`, `<TaskStats>`, `<TaskTimeline>`), the full task-bullet sigil grammar, the filter DSL, and the gotchas that normally take a debugging session to discover.

Install into any project with [skills.sh](https://skills.sh):

```bash
# From the root of the project you want the skill available in:
npx skills add thesatellite-ai/filemark
```

Or clone + symlink manually if you prefer:

```bash
# global Claude Code skill:
mkdir -p ~/.claude/skills
curl -sL https://raw.githubusercontent.com/thesatellite-ai/filemark/main/skills/filemark/SKILL.md \
  -o ~/.claude/skills/filemark/SKILL.md

# or per-project:
mkdir -p .claude/skills/filemark
curl -sL https://raw.githubusercontent.com/thesatellite-ai/filemark/main/skills/filemark/SKILL.md \
  -o .claude/skills/filemark/SKILL.md
```

Once installed, the skill auto-loads the moment the agent is asked to edit a `.md` / `.mdx` file that will be viewed in filemark — no manual invocation needed.

## Usage

Three ways to open a file. Pick whichever fits your habits.

### 1. Visit a `file://` URL

Paste or click any `file:///path/to/something.md`. Filemark intercepts it, renders beautifully, and rewrites the URL into a copyable, shareable form. The fastest path for documentation you keep bookmarked.

### 2. Drag & drop

Drop one file, many files, or a whole folder from Finder / Explorer onto the viewer. Filemark reads the folder's real absolute path automatically — so features like "Open in VS Code" and "Reveal in Finder" light up without you configuring anything.

### 3. Open Folder

Click **Open Folder** in the top-right. Pick a directory. Filemark walks it, collects every supported file, and keeps the folder remembered across browser restarts.

## Custom components in markdown

Rich components, in plain markdown, with zero build step on your end.

### Callouts (five variants)

```md
<Callout type="tip" title="Pro tip">

Use <kbd>⌘K</kbd> to search across every open file.

</Callout>
```

Types: `note`, `tip`, `info`, `warning`, `danger`. Leave blank lines inside the
component so markdown inside still renders.

### Tabs

```md
<Tabs>
  <Tab label="npm">

    npm install filemark

  </Tab>
  <Tab label="pnpm">

    pnpm add filemark

  </Tab>
</Tabs>
```

### Collapsible details

```md
<Details summary="Click to expand">

Hidden content goes here. Markdown inside works with blank lines.

</Details>
```

### Diagrams, inline

Fence a block with ` ```mermaid `:

````md
```mermaid
flowchart LR
  Drop[Drop file] --> Render[Rendered view]
```
````

Or fence a schema with ` ```schema `, ` ```prisma `, or ` ```dbml ` and get an interactive ER diagram in the middle of your docs.

### Interactive datagrid from CSV

Fence any block with ` ```csv ` or ` ```tsv ` and it renders as a sortable,
filterable, resizable grid:

````md
```csv type:priority=status(P0:danger,P1:warn,P2:info) type:owner=avatar agg:revenue=sum title="Q2 roadmap" sort=priority row-numbers selection group-by=priority
id,title,priority,owner,revenue
T-1,Ship datagrid core,P0,Ada Lovelace,12500
T-2,Wire forms,P1,Grace Hopper,3400
T-3,Theme v2,P2,Margaret Hamilton,2200
```
````

18+ rich column types (`status`, `tags`, `avatar`, `checkbox`, `rating`,
`progress`, `currency(USD)`, `percentage`, `filesize`, `date`, `relative`,
`url`, `email`, `phone`, `color`, `sparkline`, `icon`, `country`, `duration`,
`range`, `code-block`, `json`, `image`, `id`). Multi-column sort
(shift-click), typed filter UIs per column, row selection + bulk copy
(CSV / MD / JSON to clipboard), column resize + auto-fit, pinned columns,
aggregation footer, row grouping, row-expansion detail panel, density
toggle, full-screen view, raw-source toggle, URL-sync for shareable views.

Prefer a component-style invocation:

```md
<Datagrid src="./team.csv"
  title="Team"
  sort="name"
  id-column="id"
  row-numbers="true"
  meta="type:status=status type:avatar=avatar" />
```

`src=` accepts relative paths (resolved via the folder handle) or
absolute URLs (fetched directly — `host_permissions: ["<all_urls>"]`
in the manifest bypasses CORS). See `examples/datagrid-full.md` for the full
info-string grammar in worked examples.

### YAML frontmatter

```md
---
title: My Document
description: A short summary
tags: [getting-started, tutorial]
---

# Body content starts here
```

Renders as a compact metadata card — title, subtitle, tag pills, and a grid for everything else.

### Charts from CSV

```md
<Chart src="./metrics.csv" type="line" x="month" y="revenue,expenses" title="Q1 burn" />
```

Or fence a block with ` ```bar `, ` ```line `, ` ```pie `, ` ```area `, ` ```scatter `, ` ```funnel `, or ` ```radar `. Inline data, recharts under the hood, formatters + by-pivot + tags supported. See `examples/chart-full.md`.

### Kanban boards from CSV (or from tasks)

```md
<Kanban src="./roadmap.csv" group-by="status" card-title="title" />
```

Or feed it a markdown task list with `<Kanban md group-by="status" />` — same data, no separate CSV. See `examples/kanban-full.md`.

### Markdown-native tasks

Every `- [ ]` bullet picks up filemark's task DSL:

```md
- [ ] Ship payments v2 @alice !p0 ~2026-05-10 (launch) #infra ^task-pay-v2
- [/] Refactor parser @grace !p1 &2h
- [x] Project kickoff @aman =2026-04-22
```

Sigils: `@owner` `!p0..p4` `~due` `^stable-id` `(project)` `#tag` `&estimate` `every:weekly` `after:^id`. Six statuses (`[ ]` `[/]` `[x]` `[!]` `[?]` `[-]`). Then project them into views:

```md
<TaskStats md></TaskStats>
<TaskList filter="is:open AND priority<=p1" group-by="owner" sort="priority:asc"></TaskList>
<Kanban md group-by="status"></Kanban>
<TaskTimeline md lane="owner"></TaskTimeline>
```

Plus a cross-file **Task Panel** in the chrome extension (⌘T) that aggregates tasks across every opened doc with filter / group / scope / search. See `examples/tasks-full.md`.

### Mindmaps (markmap engine)

Fence any block with ` ```mindmap ` and get a real interactive mindmap — pan, zoom, fullscreen, KaTeX-in-nodes, frontmatter directives:

````md
```mindmap height=560 Quarterly themes
- Q3 — Visualize
  - Charts
  - Kanban
- Q3 — Plan
  - DocBlock
  - OKRtree
```
````

Mouse wheel zooms, click-drag pans, `+` / `-` / `0` / `F` keyboard shortcuts. See `examples/mindmap-full.md` for 13 worked patterns.

### Planning templates — one component, six shapes

Single `<DocBlock>` with `kind=` smart presets covers PRFAQ / RFC / Pitch / PostMortem / MeetingNotes / DailyNote:

```md
<DocBlock kind="rfc" status="proposed" id="RFC-0042" date="2026-04-25" title="Adopt filemark for all planning docs">

### Status
### Context
### Proposal
### Alternatives
### Risks
### Decision

</DocBlock>
```

`kind="prfaq"` for press-release-first, `kind="pitch"` for Shape-Up, `kind="postmortem"` (with `severity="sev2"`), `kind="meeting"` (with `attendees="alice,bob"`), `kind="daily"` (with `mood="focused"`), or no `kind=` for a custom block. See `examples/planning-v2-full.md`.

### Decision frameworks

```md
<WeightedScore title="Pick the next infra investment">
<Criterion name="Effort"  weight="2" inverse />
<Criterion name="Impact"  weight="3" />
<Option name="Refactor parser"  scores="3,4" />
<Option name="Cache layer"      scores="2,3" />
<Option name="Rewrite from 0"   scores="5,5" />
</WeightedScore>

<Matrix2x2 x-axis="Effort" y-axis="Impact" title="Roadmap candidates">
<Item x="0.2" y="0.9">Quick win</Item>
<Item x="0.85" y="0.85">Big bet</Item>
</Matrix2x2>

<DecisionTree question="Should we migrate?">
<Branch label="yes">…</Branch>
<Branch label="no">Stay on current platform.</Branch>
</DecisionTree>

<FiveWhys problem="The deploy on 2026-04-22 broke production">
<Why>The migration ran out of order.</Why>
<Why>The deploy script doesn't sequence migrations.</Why>
…
</FiveWhys>
```

Plus `<OKRtree>` (with task-derived progress %), `<Roadmap>` (now/next/later columns), `<Timeline>` (date axis with lanes), `<Backlinks>` (inbound `[[wikilink]]` panel), `<DocStatus>` (inline status pill), and `<ReadingTime>` (auto-counted minutes chip). See `examples/planning-v2-tier2.md` and `examples/planning-v2-tier3.md`.

### Examples directory

Every component above has a worked showcase in `examples/`. Open [`examples/INDEX.md`](./examples/INDEX.md) for the per-component catalogue with one-line use cases — or open the live playground at https://khanakia.com/apps/filemark/demo and pick from the sidebar.

## Keyboard shortcuts

All bare keys, all gated against inputs so you can type freely in the search or filter boxes. All individually configurable on the options page.

| Action | Shortcut |
| --- | --- |
| Search | <kbd>⌘K</kbd> |
| Toggle sidebar | <kbd>⌘B</kbd> |
| Toggle Table of Contents | <kbd>\\</kbd> |
| Fullscreen viewer | <kbd>F</kbd> |
| Rendered ↔ Raw source | <kbd>R</kbd> |
| Next tab | <kbd>]</kbd> |
| Previous tab | <kbd>[</kbd> |
| Close tab | <kbd>X</kbd> |
| Jump to tab *n* | <kbd>1</kbd>–<kbd>9</kbd> |
| Focus folder filter | <kbd>/</kbd> |
| Close overlays / exit fullscreen | <kbd>Esc</kbd> |

## Options & customization

Click the gear in the top-right, or visit
[`chrome://extensions`](chrome://extensions) → Filemark → **Extension
options**. Everything syncs across your Chrome profiles automatically.

- **File formats** — enable / disable each of the seven formats individually
- **JSON viewer** — theme (nine choices), collapse depth, long-string truncation, indentation, data-type badges, size hints, clipboard icons
- **Keyboard shortcuts** — per-shortcut on/off plus a master disable
- **Appearance** — light / dark / sepia, font family, size, line height, content width

## How Filemark compares

| | Filemark | Most markdown extensions | Online viewers | Obsidian / VS Code |
| --- | :---: | :---: | :---: | :---: |
| **MV3-native** | ✅ | ⚠️ (most are MV2) | — | — |
| **GitHub-flavored markdown** | ✅ | ⚠️ partial | ✅ | ✅ |
| **MDX custom components** | ✅ | ❌ | ❌ | ⚠️ |
| **KaTeX math** | ✅ | ❌ | ⚠️ | ✅ |
| **Mermaid diagrams** | ✅ | ❌ | ⚠️ | ✅ (plugin) |
| **Interactive JSON tree** | ✅ | ❌ | ⚠️ | ❌ |
| **JSONC with comments** | ✅ | ❌ | ❌ | ⚠️ |
| **SQL / Prisma → ER diagram** | ✅ | ❌ | ❌ | ⚠️ (external tool) |
| **Tabs across files** | ✅ | ❌ | ❌ | ✅ |
| **URL-shareable state** | ✅ | ❌ | ⚠️ | ❌ |
| **Full-text search across files** | ✅ | ❌ | ❌ | ✅ |
| **100% local, no cloud** | ✅ | ⚠️ | ❌ | ✅ |
| **No account needed** | ✅ | ✅ | ❌ | ✅ |
| **Zero-friction install** | ✅ | ✅ | ✅ | ❌ |
| **Auto-refresh while you edit** | ✅ | ❌ | ❌ | ❌ |

## Build from source

Requirements: **Node 24.15+** (or 22.22+), **pnpm 10+** (it fetches the version this project uses; if corepack starts pnpm for you, use corepack 0.37+), a recent Chrome.

```bash
git clone https://github.com/thesatellite-ai/filemark.git
cd filemark
pnpm install

# watch-rebuild while you edit
pnpm dev

# production build
pnpm build
```

The output lives in `apps/chrome-ext/dist/`. Reload the Filemark card at
[`chrome://extensions`](chrome://extensions) after each production build.

## Frequently asked questions

**Is any of my data sent anywhere?**
No. Filemark runs entirely in your browser. No server, no telemetry, no analytics. Your settings sync through Chrome's own `storage.sync`, which Google end-to-end encrypts when you have sync enabled.

**Does it work offline?**
Yes. Once installed there is zero network dependency for rendering.

**Why doesn't the extension edit files?**
The Chrome extension is a *reader*, made to show your content at its best, and it stays one. For editing, use your editor and turn on auto-refresh: edit there, watch it update here live. The [Mac app](#desktop-app-macos) can edit: it opens every file for reading, and `⌘E` switches the same tab to an editor.

**Can I open really big files?**
Yes. JSON files up to 1 MB render with full expansion; above that, the tree renders collapsed for speed. Very large markdown files render fine — scroll and search both work on 500-page documents.

**Can I customize the keyboard shortcuts?**
You can turn each shortcut on or off individually. Full chord rebinding (VS Code-style) is on the roadmap.

**Will it replace VS Code / Obsidian?**
For editing, no. For *reading* local markdown and JSON, for most developers, yes — Filemark opens faster, looks better, handles schemas and JSON natively, has a real tabs + library UX, and doesn't need a separate app launch.

**What about security?**
Filemark is Manifest V3-native with the strictest content security policy Chrome enforces. It does not use `unsafe-eval`, does not run remote scripts, and does not require any permissions beyond storage. Folder access is governed by the browser's File System Access API and is revocable at any time.

**How do I trust the code?**
Filemark is open source. Read the [source](https://github.com/thesatellite-ai/filemark), audit the manifest, watch the network traffic. What you see is what you get.

**Can I use it in an air-gapped / offline environment?**
Absolutely — install it from source, unpack the build, distribute the `dist/` folder internally. No network calls are made after installation.

## Roadmap

- **Code-file renderer** — `.ts`, `.tsx`, `.js`, `.jsx`, `.py`, `.rs` and friends, with line anchors and copy-link
- **YAML / TOML renderers** — first-class structured viewers, not just syntax highlighting
- **Image viewer** — zoom, pan, pixel-peep for `.svg`, `.png`, `.jpg`, `.webp`
- **ORM schema auto-detection** — Drizzle, TypeORM, Sequelize, MikroORM, Kysely
- **Link graph** between markdown files (backlinks already show with `<Backlinks>`)
- **VS Code-style keyboard rebinding** with chord capture and conflict detection
- **Full MDX with JavaScript expressions** via a sandboxed iframe

### Shipped

- **Desktop app for macOS** — one window per project, live files, editing, reviews and a `filemark` command. See [Desktop app](#desktop-app-macos). [Download it](#get-the-mac-app).
- **Standalone `.csv` / `.tsv` viewer** — the same data grid as inside markdown, in Chrome and VS Code
- **VS Code extension** — the same renderers inside a VS Code webview: live preview, open-to-the-side, two-way editor↔preview scroll sync, double-click-to-source, interactive task checkboxes that write back to the file, a GitHub-preview toggle, image export, and a workspace task tree. See [`apps/vscode`](./apps/vscode/README.md). On the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=khanakia.khanakia-filemark) and [Open VSX](https://open-vsx.org/extension/khanakia/filemark) (Cursor, VSCodium, Windsurf).

---

<p align="center">
  <em>
    Built for people who read a lot of markdown.<br/>
    Local-first · MV3-native · The Satellite AI.
  </em>
</p>

## Names guard

Before contributing, enable the repo's git hooks once per clone: `git config core.hooksPath .githooks`. They run `scripts/check-names.sh`, which blocks private names (clients, people, internal hosts) from commits, commit messages and pushes. It reads a word list kept outside the repo (`$NAMES_GUARD_FILE` or `~/.config/names-guard/terms.txt`) and skips with a warning when there is none. Run it over the whole tree with `scripts/check-names.sh --all`. Words that are legitimate in this repo go in `.github/names-allow.txt`.

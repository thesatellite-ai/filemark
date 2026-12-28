# Playbook: find and read

**Intent:** "where did I write about the build order", "find TODO in my docs", "what is open in the tasks", "which headings does the spec have".

All of these work with the window closed, and none of them changes what the user sees.

## Search

```bash
filemark search "build order" --json
filemark search TODO --project Site --folder ./docs --limit 20 --json
```

Capitals don't matter unless you add `--case`; `--word` matches whole words and `--regex` takes a regular expression. Each hit has `path`, `line` (null when the file name matched) and `text`. A hit is a line (or a file name): a line with the text three times is one hit. `data.total` is every hit (`data.totalExact` false when there were too many to count); when `data.truncated` is `true`, `data.more` is the option that shows the rest (`--limit 893`). `--limit` is 50 by default. `data.skipped` lists files too large or unreadable to search. `--folder` takes a project folder's name in the sidebar, or a path to any folder inside the project, at any depth (`./docs/plans`); a path that is not there fails with `Folder not found: PATH`. Only when the user wants the results on screen, add `--show` (with `--background`): the window's search panel then shows `Folder: docs/plans`, and its x searches the whole project again. In the app the user can do the same: the folder's search button in the sidebar, right-click > Search in this folder, ⇧⌥F, or Search in folder… in the palette.

When you don't know which project holds it, search them all. Only reads: no project is opened or changed.

```bash
filemark search "build order" --all --json
```

Each hit also has `project` and `projectId`; `data.missing` lists folders that are gone and were skipped (`{project, path}`). `--limit` is shared fairly: each project with hits gets a part, then each of its files, so a project with hits never looks empty. `data.byProject` lists `{project, projectId, hits, shown, files}`; `total`, `totalExact` and `more` are as above, over all projects. `--all` can't be used with `--project`, `--folder` or `--show`.

To find text in one file, as the window's find bar does:

```bash
filemark find docs/PLAN.md "build order" --json
```

## Read a file

```bash
filemark file headings docs/PLAN.md --json
filemark file text docs/PLAN.md
filemark file show docs/PLAN.md --json
```

`file headings` gives each heading's `line`, `level` and `text`: use it to pick the part to read, or the line or heading to open. `file show` gives size, dates, whether it is starred, the groups that hold it, and how many headings and tasks it has.

## Tasks

Tasks are the checkbox lines in the project's documents. The filter words are the task panel's.

```bash
filemark tasks --json
filemark tasks --filter is:open --json
filemark tasks Site --filter is:overdue
filemark tasks --file docs/TASKS.md --filter "owner=alice AND priority<=p1" --sort due:asc --json
```

How a task line is written: the labels go at the end of the line, after the text, as in `- [ ] Write the intro @alice !p1 ~2026-12-20 (site)`. `!p0` is the most urgent and `!p3` the least; `!high`, `!med`, `!low` are other names of p0, p1, p2. Every label:

| Label | Write | Also | Filter |
|---|---|---|---|
| owner | `@alice` | `@alice @bob` | `owner=alice` |
| priority | `!p1` | `!p0`, `!p3`, `!high`, `!med`, `!low` | `priority<=p1` |
| due | `~2026-12-20` | `~today`, `~eow`, `~+3d` | `due<=2026-12-31` |
| start | `^2026-04-23` | `^monday` | `start>=2026-04-01` |
| estimate | `&2h` | `&30m`, `&3d`, `&1w` | `estimate>1h` |
| percent | `%60` |  | `percent>=50` |
| cost | `$1200` | `$500usd` | `has:cost` |
| tag | `#backend` | `#area/work` | `tag=backend` |
| project | `(launch)` |  | `project=launch` |
| area | `.work` | `.work/home` | `area=work` |
| goal | `*q3-goal` |  | `goal=q3-goal` |
| recurrence | `every:weekly` | `every:daily`, `every:mon,wed,fri`, `every:2weeks` | `is:recurring` |
| id | `^task-ship` |  | `after:task-ship` |
| after | `after:task-ship` | `after:task-a,task-b` | `is:blocked` |
| related | `related:task-ship` |  | `has:dep` |
| created | `+2026-04-01` |  | `created>=2026-04-01` |
| completed | `=2026-04-19` |  | `completed>=2026-04-01` |

A word like `due:2026-12-20` or `est:3h` is no label: it stays in the text, `due` stays null, and the task's `problems` says the right way (`~2026-12-20`). `filemark check` lists such problems too.

The order is the task panel's: priority, then due date, then text. For the order in the files, add `--sort file,line`.

Each task has `path`, `line`, `status` (todo, wip, done, blocked, question, cancelled), `text`, `priority`, `due`, `owners`, `tags`, `project` (the task's own `(project)` word, or null when it has none; not the Filemark project), `id` (its `^id`, or one made from file, line and text), the other labels of the table (`estimate`, `start`, `percent`, `cost`, `area`, `goal`, `recurrence`, `created`, `completed`, `after`, `related`) and `problems`. A file over 16 MB is not read; a note names it. More filter words: `is:today`, `is:blocked`, `tag=area/work`, `status not in (done, cancelled)`, `due<=+3d`, `text:"two words"`, joined with `AND`, `OR`, `NOT`. `owner=alice` also finds a task that alice shares with others. A word that is not known is an error (exit code 1) that lists the ones that are; `filemark help tasks` has them all.

**To finish a task**, edit its line in the file: `- [ ]` becomes `- [x]`. `filemark tasks` shows it as done the next time you run it. There is no command that ticks a task, and a tick the user makes in the window is kept by Filemark only: the file, and so `filemark tasks`, still has it open.

## What changed since the user read it

A file counts as read when the window shows it. `file unread` lists the files that changed since; the sidebar marks them with a dot. Works with the window closed.

```bash
filemark file unread --json
filemark file mark-read docs/API.md
filemark file mark-read
```

`file unread` gives paths only, not what changed. Next steps:

- To read the file now: `filemark file text docs/API.md`.
- To see what changed, the file needs revisions on **before** the change: `filemark revision on docs/API.md`, then later `filemark revision diff docs/API.md` (it works for a file the window does not show). Without revisions, Filemark keeps no older text.

`file mark-read` with no files marks every file of the project as read. Only do that when the user asks: it clears their dots.

## Links

```bash
filemark file links docs/PLAN.md --json
filemark file links docs/API.md --from
filemark links check --json
```

`file links` lists where each link of a file goes; `--from` lists the files that link to it. In `--json`, a link's `project` is null when it stays in the file's own project (or leaves every project); it names the other project when the link goes into one (kind `project`). In `file links`, a link to a missing file shows as `BROKEN, looked for PATH` (kind `broken` in `--json`), and a link to a heading the file does not have as `MISSING HEADING #x in PATH` (kind `missing-heading`). `links check` lists both for the whole project, as `looked for PATH` and `no heading #x in PATH`, and ends with a count. It exits 0 even when it finds broken links, so read `brokenCount` in `--json` (each entry of `broken` has `kind`: `missing-file` or `missing-heading`). `filemark tab back` and `filemark tab forward` step through the files and places the window showed (links, headings, search results, tabs, `open`), like a browser, in the shown tab group only; each group has its own history, kept until the window closes. They need the window open, and at the end of the history they fail with exit 1.

After you move or rename a file or folder in a shell (`mv`), run `filemark links update OLD NEW --dry-run` to list the links in the project's documents that still point at the old place, then the same without `--dry-run` to change them. Each link keeps its style (relative, `/from-the-top`, `./guide` without `.md`, `[[Name]]`); links that were broken before are left alone; a document with unsaved text in a window is skipped and listed with `skipped` in `--json`. A rename or move in the app itself asks the user the same question on its own.

## Then show it

When the user should see what you found, open it at the line, in the background:

```bash
filemark open docs/PLAN.md:120 --background
```

## Give the user a summary

There is no export or print command. Write the summary as a Markdown file yourself, in one of the project's folders, then add it as a tab: the user finds it there, and what they are reading stays on screen (rule 6). Filemark sees a new file at once.

```bash
filemark tab add docs/SUMMARY.md
```

Use `filemark open docs/SUMMARY.md --background` only when the user asked to see it now.

# Tasks, notes and revisions

See the open tasks of all documents in one list, write notes on a text without changing it, and look back at earlier versions.

## Tasks

A task is a line that starts with `- [ ]`. Words at its end give it an owner, a priority, a due date or a tag:

```markdown
- [ ] Order the seeds @sam !high ~2026-12-20 #shop
```

`!p0` is the most urgent and `!p3` the least. `!high`, `!med` and `!low` are other names of `!p0`, `!p1` and `!p2`.

Every label, how to write it, and a filter that finds it:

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

Labels are read from the end of the line back, and reading stops at the first plain word. So in `- [ ] Call @alice about the plan !p1`, `@alice` is part of the text and `!p1` is the priority. A word Filemark does not know, such as `est:3h`, stays in the text, in the page, the Tasks panel and `filemark tasks` alike. When a label is quite surely written the way of another tool, such as `due:2026-12-20` or `~3h`, the task shows a ⚠ that says the right way when you point at it, and `filemark check` and `filemark tasks` say it too.

Press `⌘T` for the Tasks panel: all tasks of the project, with filters such as Open, This week and Overdue. Click one to go to its line.

```bash
filemark tasks
filemark tasks --filter is:overdue
filemark tasks --filter "owner=sam AND is:open" --sort due:asc
filemark tasks --file docs/plan.md --json
filemark view set tasks on
```

A filter can also be `status not in (done, cancelled)`, `due<=+3d`, `estimate>2h` or `text:"two words"`. `owner=sam` finds every task sam is on, also one with more owners. A filter word that Filemark does not know is an error that lists the ones it knows; so does `filemark help tasks`.

**To finish a task for everybody, change its line in the file:** `- [ ]` becomes `- [x]`. The page, the panel and `filemark tasks` show it as done at once, also while the file is open.

Clicking a task's box ticks it only for you, in Filemark. The file stays as it is, so `filemark tasks` still lists the task as open. Your tick stays when the file changes elsewhere. When the file itself ticks that task too, your tick is no longer needed and goes; from then on the box shows what the file says.

## Notes

1. Select some text.
2. Click the note button next to it and write your note.
3. Open the notes panel to see all notes of the file, copy them, or mark one as resolved.

Notes are kept with the project, not in your file, and are there again after a restart.

```bash
filemark note add docs/plan.md --line 12 "Say who owns this step"
filemark note list docs/plan.md
filemark note edit docs/plan.md 1 "Name the owner"
filemark note export docs/plan.md
filemark note remove docs/plan.md 1
filemark note clear docs/plan.md
```

The `note` commands work on the file the window shows. To read the notes of any file, use `filemark review notes docs/plan.md`; see [Work with agents](./work-with-agents.md).

## Revisions

Turn on revision mode for a file and Filemark keeps its last 5 versions while it changes. Use the revision button at the top right, then **View changes** to compare.

```bash
filemark revision on docs/plan.md
filemark revision save docs/plan.md
filemark revision list docs/plan.md
filemark revision show docs/plan.md 1
filemark revision diff docs/plan.md 1 current
filemark revision view docs/plan.md 1
filemark revision restore-view docs/plan.md
filemark revision remove docs/plan.md 1
filemark revision clear docs/plan.md
filemark revision off docs/plan.md
```

`revision view` shows an old version in the window; `restore-view` goes back to the present text. Neither changes the file.

## Good to know

- The task panel and `filemark tasks` read files up to 16 MB. `filemark tasks` names a larger file in a note.
- To see what a program changed since you last looked, you need no revisions: see [changes](./work-with-agents.md#see-what-changed).
- A new version is kept only while a window shows the file.
- `note clear` and `revision clear` do not ask first.

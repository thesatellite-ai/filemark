---
name: filemark-desktop
description: Drive the Filemark Desktop app with the `filemark` command to show the user a file at a line or heading, search their projects, read their notes and tasks, or set up tab groups. Use when asked to open or show something in Filemark, or what the user has open or noted there. Not for writing or formatting documents (that is the filemark skill).
---

# Filemark Desktop: show and read the user's documents

Filemark Desktop is a Mac app that shows the documents of a project (Markdown, MDX, JSON, CSV and more) in one window per project. The `filemark` command drives it: open a file at a line, search, list tasks, read the user's notes, switch tab groups, change what the window shows. Every command answers with what happened.

Filemark is a **reader**. No command changes a document. To change a file, edit it on disk yourself; the window shows the new text on its own.

## Words

| Word | Meaning |
|---|---|
| project | A named set of folders. It has one window, open or closed. |
| PROJECT | How a command names a project: its name (any capitals), its id, or a path inside one of its folders (`./docs`). Left out, it is the project of the folder you are in. A plain word only for `files`, `tasks`, `links check`, `file unread`, `file recent`, `file starred`, `file unsaved`, `file undo`, `file redo`, `file show-all`, `tab list`, `group list`, `folder list`, `folder rescan` and `project show/open/close/rename/remove`; the others take `--project PROJECT`, and commands on a FILE find it from the file. Outside every project folder, name it. |
| FILE | A path to a file, from the folder you are in. `open` also takes `FILE:LINE`. |
| tab | A file open in the window. A **preview** tab (slanted text) shows a file for a quick look and the next preview replaces it. A **pinned** tab stays at the left and "close others" keeps it. |
| side | The window can show two sides, left and right, each with its own tabs. The **active** side is the one commands and keys act on. |
| group | A named set of tabs in a project. Every project has **Default**, always number 1. One group is shown at a time, and files you open go into it. GROUP is a name, a number or an id. |
| locked group | Goes back to its saved tabs each time it is opened again. `tab add`, `tab copy` and `tab move` change it only while the window shows it, and `group save` keeps the change. |
| note | A comment the user left on a line of the file the window shows. The file itself does not change. Notes live only in the window: they are gone when it closes or shows another file. |
| revision | A copy of a file's text that Filemark saved, to compare later. Kept only for files with revisions on. |
| palette entry | One action of the app's command palette, with an id like `next-tab`. `filemark run next-tab` runs it. |

## Rules

1. **Don't take over the screen.** Add `--background` to the commands that open a window (`open`, `project open`, `project add`) unless the user asked to see it now. Other commands never bring a window to the front. `--background` still changes what the window shows; `tab add` does not.
2. **Use `--json` when you read the answer.** It prints `{"ok":true,"data":…}` or `{"ok":false,"error":{"code":"…","message":"…"}}`. Each command's help names the fields of `data`. Without `--json` you get short text for people. When saved data could not be read (a broken file, a project from a newer version), the next command prints `Note: …` lines on stderr, or a `notes` array with `--json`: tell the user.
3. **Exit codes:** 0 done, 1 failed (read the message), 2 wrong usage (the message shows the right usage).
4. **Some commands need the project's window** (`view`, `note`, `fold`, `commands`, `run`, `side open`, `side focus`, `side together`, `side move`, `side close`, `tab reopen`, `tab back`, `tab forward`, `revision view`, `file edit`, `file save`, `file revert`, `file compare`). When it is closed they fail with `not_open` and print the command that opens it. Everything else works with the window closed.
5. **Deleting does not ask.** `group remove`, `note clear`, `revision clear`, `project remove` and `file delete` act at once: be sure first. `file delete` puts files in the Trash (the user gets them back in Finder; `file undo` does not take a delete back). `run` is different: an entry that asks in the app needs `--yes`.
6. **Never open another file in a window the user is reviewing** without asking: its notes are lost when it shows another file. Read files with `file text` instead.
7. **A busy window can take up to 60 seconds to answer.** If a command fails after waiting, check with `filemark status` before you try again.
8. **A command that only reads never starts Filemark.** With Filemark closed, `project list`, `tab list`, `files`, `search`, `tasks`, `settings get` and the other reading commands answer from the stored files, the same as with it running (every project then has `open: false`). Commands that need a live window (`view`, `note`, `fold`, `commands` and the like) fail with `not_running`. Commands that show or change something (`open`, `group add`, `tab pin`, `settings set`, `search --show`) start it in the background. `filemark help NAME` says which, under "With Filemark closed". So a check that runs in a loop never keeps Filemark open: the user can quit it.
9. When you are not sure of a command, `filemark help open` shows its options, output and examples (any command in place of `open`). `filemark skills get cli` is the full reference.

## Errors

| `error.code` | Means | Do |
|---|---|---|
| `not_found` | No such project, file, tab, group, note, revision or heading | The message often lists what exists, and for a mistyped project or group name says `Did you mean "Site"?`; pick from it |
| `ambiguous` | Several projects match the name | Use the project id the message lists |
| `not_open` | The command needs the project's window and it is closed | Run the command the message gives, if the job needs the window |
| `not_running` | Filemark is closed and the command needs its window | If the job needs it, `filemark app start`; else tell the user it is closed |
| `canceled` | The user pressed Cancel when the window asked to save its changes (`app quit`, `project close`); nothing closed | Leave it: the user chose to keep it open |
| `disk` | The disk refused a write: no permission, a read-only disk or folder, or a full disk. The message names the file | Tell the user; nothing was changed |
| `window_closed` | The window closed while it was busy with the command | Check with `filemark status`, then try again |
| `invalid` | The value can't be used here, or the window shows another file | The message says what to type |
| `not_supported` | Filemark can't show this kind of file, or the app is older than the command | Tell the user |
| `internal` | Something broke in the app | Tell the user the message; the log file is the `log` field of `filemark status --json` (also `filemark app data-folder --json`) |

Wrong words (exit 2) print the usage and suggest the nearest command or option.

## Which command

| Job | Command |
|---|---|
| Is the app running, which projects are open | `filemark status --json` |
| Show the user a file at a line or heading | `filemark open docs/PLAN.md:120 --background` |
| Find text in a project, or in every project | `filemark search "build order" --json`, `filemark search "build order" --all --json` |
| Find text in one file | `filemark find docs/PLAN.md "build order" --json` |
| List a project's files | `filemark files --json` |
| Read a file's headings or text | `filemark file headings docs/PLAN.md --json`, `filemark file text docs/PLAN.md` |
| List tasks in the documents | `filemark tasks --filter is:open --json` |
| Find broken links | `filemark links check --json` |
| Fix links after moving a file in a shell | `filemark links update OLD NEW --dry-run`, then without `--dry-run` |
| See projects, their folders and groups | `filemark project list --json`, `filemark project show --json` |
| Make a project from folders | `filemark project add ~/work/site --name Site --no-open` |
| Make a group of files | `filemark group add Review --file docs/PLAN.md --file docs/API.md` |
| See and switch tab groups | `filemark group list --json`, `filemark group open Review` |
| Close a tab | `filemark tab close docs/PLAN.md --json`. It does not ask about unsaved text: that text stays kept, and `unsavedKept` names each closed file that has some |
| See the open tabs | `filemark tab list --json` (each tab has `group` and `side`; Help, Settings, Keyboard shortcuts and settings.jsonc have their name in `page`) |
| Show a file for a quick look, or keep a tab at the left | `filemark tab show docs/NOTES.md --preview`, `filemark tab pin docs/PLAN.md` |
| Show two files side by side | `filemark open docs/API.md --side --background`, then `filemark side show --json`; `filemark side together on` scrolls them together |
| Files that changed since the user last read them | `filemark file unread --json`, `filemark file mark-read docs/API.md` |
| Fold or unfold sections of the shown file | `filemark fold list docs/PLAN.md`, `filemark fold close docs/PLAN.md "Build order"` |
| Go back or forward through the files and places the shown tab group showed | `filemark tab back`, `filemark tab forward` |
| Read the user's notes | `filemark view show --json`, then `filemark note list docs/PLAN.md --json` |
| Compare saved revisions of a file | `filemark revision list docs/PLAN.md --json`, `filemark revision diff docs/PLAN.md` |
| Scroll the window, or see which lines are in sight | `filemark view scroll "Build order"`, `filemark view show --json` (`line` to `lastLine`) |
| See or change what the window shows | `filemark view show --json`, `filemark view set mode raw`, `filemark view set breadcrumbs off` |
| Read or change a setting | `filemark settings list --json`, `filemark settings set theme.mode dark`; all are kept in one file, `filemark settings path`, checked with `filemark settings check` |
| How to do something in the app, by mouse, key or command | `filemark features group` |
| Give the user a file without changing what they see (a summary you wrote: there is no export command) | `filemark tab add docs/SUMMARY.md`, then tell them |
| Which key does what, or change a key | `filemark shortcuts tab --json`; keys are settings: `filemark settings get shortcuts.toggle-raw`, changed with `settings set` |
| Make, rename, move, copy or delete files | `filemark file new docs/IDEAS.md --text "# Ideas"`, `filemark file rename docs/IDEAS.md PLANS.md`, `filemark file move docs/PLANS.md notes`, `filemark file delete docs/OLD.md`; open tabs, stars and notes follow a rename or move; `filemark file undo` takes back the last one (not a delete) |
| Replace a file's text | Text on stdin: `filemark file write docs/PLAN.md --json`. It refuses while the user has unsaved text for the file (`filemark file unsaved --json` lists them): ask before you add `--force` |
| Anything else the app can do | `filemark commands --json`, then `filemark run next-tab` |

## Playbooks

Step by step for the common jobs. Read one by its name, like `filemark skills get show-a-document`.

- [show-a-document](playbooks/show-a-document.md): show the user a file, at the right place, without stealing the screen; side by side, preview and pinned tabs, folds.
- [set-up-a-project](playbooks/set-up-a-project.md): make a project from folders, one tab group per topic, lock a group.
- [review-with-notes](playbooks/review-with-notes.md): read the user's notes on a file, answer them, compare revisions.
- [find-and-read](playbooks/find-and-read.md): search, read headings and text, list tasks, check links, see what changed since the user read it.
- [change-settings](playbooks/change-settings.md): change a setting with a command or in settings.jsonc, check the file, values one project keeps for itself.

The full command reference: [cli](references/cli.md) (`filemark skills get cli`).

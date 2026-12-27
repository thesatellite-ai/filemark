---
name: filemark-desktop
description: Drive the Filemark Desktop app with the `filemark` command to show the user a file, ask them to review it, read their notes and tasks, see which edits they rejected, check documents for broken parts, or search projects. Use when asked to open, show or review something in Filemark. Not for writing or formatting documents (that is the filemark skill).
---

# Filemark Desktop: show and read the user's documents

Filemark Desktop is a Mac app that shows the documents of a project (Markdown, MDX, JSON, CSV and more) in one window per project. The `filemark` command drives it: open a file at a line, search, list tasks, read the user's notes, switch tab groups, change what the window shows. Every command answers with what happened.

You never need permission from Filemark to edit. Change a file on disk with your own tools and go on working: the window shows the new text on its own, and the user can look at each change later and put pieces back.

## Words

| Word | Meaning |
|---|---|
| project | A named set of folders. It has one window, open or closed. |
| PROJECT | How a command names a project: its name (any capitals), its id, or a path inside one of its folders (`./docs`). Left out, it is the project of the folder you are in. Every command that works on a project takes `--project PROJECT`; where the help shows PROJECT as a word (`filemark files Site`), both ways work. Commands on a FILE find the project from the file. Outside every project folder, name it. |
| FILE | A path to a file, from the folder you are in. When nothing is there, `NAME/path` is a file in the folder that the sidebar lists as NAME, such as `guides/intro.md` in a folder from GitHub; commands that change a file want the full path, and the error gives it. `open` also takes `FILE:LINE`. |
| tab | A file open in the window. A **preview** tab (slanted text) shows a file for a quick look and the next preview replaces it. A **pinned** tab stays at the left and "close others" keeps it. |
| side | The window can show two sides, left and right, each with its own tabs. The **active** side is the one commands and keys act on. |
| group | A named set of tabs in a project. Every project has **Default**, always number 1. One group is shown at a time, and files you open go into it. GROUP is a name, a number or an id. |
| locked group | Goes back to its saved tabs each time it is opened again. `tab add`, `tab copy` and `tab move` change it only while the window shows it, and `group save` keeps the change. |
| note | A comment the user left on a line of the file the window shows. The file itself does not change. Notes are kept with the project, so they are there after a restart. `review notes` reads them for any file; the `note` commands work on the file the window shows. |
| review | A request to look at one or more files, with a message. The user adds notes and presses Done. It never blocks you. |
| change | A piece of text another program (you too; `file write` only while a review is open) changed on disk since the user last accepted. **Accept** marks it seen, **reject** puts the old lines back in the file. |
| Needs you | The user's list, over all projects, of reviews and of files changed since they were read. |
| revision | A copy of a file's text that Filemark saved, to compare later. Kept only for files with revisions on. |
| ref | A short name for one control in a window, like `kd12`. `ui snapshot` prints them, the other `ui` commands take them. |
| palette entry | One action of the app's command palette, with an id like `next-tab`. `filemark run next-tab` runs it. |

## Rules

1. **Don't take over the screen.** Add `--background` to the commands that open a window (`open`, `project open`, `project add`) unless the user asked to see it now. Other commands never bring a window to the front. `--background` still changes what the window shows; `tab add` does not.
2. **Use `--json` when you read the answer.** It prints `{"ok":true,"data":…}` or `{"ok":false,"error":{"code":"…","message":"…"}}`. Each command's help names the fields of `data`. Without `--json` you get short text for people. When saved data could not be read (a broken file, a project from a newer version), the next command prints `Note: …` lines on stderr, or a `notes` array with `--json`: tell the user.
3. **Exit codes:** 0 done, 1 failed (read the message), 2 wrong usage (code `usage`; the message shows the right usage). Exit 1 with `ok:true` means the command worked and the answer is no, or something was found (`check`, `links check`, `review wait` that ran out of time, `changes accept/reject` that left a file alone).
4. **Some commands need the project's window** (`view`, `note`, `fold`, `commands`, `run`, `side open`, `side focus`, `side together`, `side share`, `side move`, `side close`, `folder expand`, `folder collapse`, `tab reopen`, `tab back`, `tab forward`, `revision view`, `file edit`, `file save`, `file revert`, `file compare`, and all of `ui`). When it is closed they fail with `not_open` and print the command that opens it. Everything else works with the window closed.
5. **Deleting does not ask.** `group remove`, `note clear`, `revision clear`, `project remove` and `file delete` act at once: be sure first. `file delete` puts files in the Trash (`file undo` brings the last one back, or the user does in Finder). `run` is different: an entry that asks in the app needs `--yes`.
6. **Don't switch the file in a window the user is reviewing** without asking. Read files with `file text` instead; notes with `review notes`.
7. **A busy window can take up to 60 seconds to answer.** If a command fails after waiting, check with `filemark status` before you try again.
8. **A command that only reads never starts Filemark.** With Filemark closed, `project list`, `tab list`, `files`, `search`, `tasks`, `settings get` and the other reading commands answer from the stored files, the same as with it running (every project then has `open: false`). Commands that need a live window (`view`, `note`, `fold`, `commands` and the like) fail with `not_running`. Commands that show or change something (`open`, `group add`, `tab pin`, `settings set`, `search --show`) start it in the background. `filemark help search` (any command in place of `search`) says which, under "With Filemark closed". `export images` also starts it, without a window, and it ends again afterwards. So a check that runs in a loop never keeps Filemark open: the user can quit it.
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
| `app_closed` | Filemark was quit while the command waited (for example `review wait`) | Normal: start it again if the job needs it |
| `invalid` | The value can't be used here, or the window shows another file (exit 1) | The message says what to type |
| `usage` | The command was typed wrong: an unknown word, option or a missing argument (exit 2) | The message shows the right usage |
| `not_supported` | Filemark can't show this kind of file, or the app is older than the command | Tell the user |
| `internal` | Something broke in the app | Tell the user the message; the log file is the `log` field of `filemark status --json` (also `filemark app data-folder --json`) |

Wrong words (exit 2, code `usage`) print the usage and suggest the nearest command or option.

## Which command

| Job | Command |
|---|---|
| Is the app running, which projects are open | `filemark status --json` |
| Show the user a file at a line or heading | `filemark open docs/PLAN.md:120 --background` |
| Find text in a project, or in every project | `filemark search "build order" --json`, `filemark search "build order" --all --json` |
| Find text in one file | `filemark find docs/PLAN.md "build order" --json` |
| List a project's files | `filemark files --json` |
| Read a file's headings or text | `filemark file headings docs/PLAN.md --json`, `filemark file text docs/PLAN.md` |
| List tasks in the documents | `filemark tasks --filter is:open --json`. `p0` (`!high`) is the most urgent, `p3` the least |
| Finish a task | Edit its line in the file: `- [ ]` to `- [x]`. There is no command for it, and a tick in the window does not change the file |
| Ask the user to review files, and go on working | `filemark review request docs/PLAN.md --message "Is the order right?" --json` |
| Read the answer to a review, at any time | `filemark review status r-4c1f0a --json` |
| Answer a note | `filemark review reply n-1a2b3c "Moved to step 1" --resolve` |
| See which of your edits the user rejected | `filemark changes list --rejected --json` |
| See, keep or put back changes | `filemark changes show docs/PLAN.md --json`, `filemark changes accept docs/PLAN.md`, `filemark changes reject docs/PLAN.md --piece ID`, `filemark changes undo --json` (says what was undone) |
| Check documents after you wrote them | `filemark check docs/PLAN.md --json` (exit code 1 when it finds something) |
| What waits for the user, in all projects | `filemark needs list --json` |
| Find broken links only | `filemark links check --json` |
| Fix links after moving a file in a shell | `filemark links update OLD NEW --dry-run`, then without `--dry-run` |
| See projects, their folders and groups | `filemark project list --json`, `filemark project show --json` |
| Make a project from folders | `filemark project add ~/work/site --name Site --no-open` |
| Read docs that are on GitHub, without cloning them yourself | `filemark folder add https://github.com/acme/guides/tree/main/docs --project Site --json`; later `filemark github update --json`. A link that takes long or failed: `filemark github jobs --json`, then `filemark github retry 1` or `filemark github cancel 1`. An update is refused while a file in the copy was changed, also by you |
| Make a group of files | `filemark group add Review --file docs/PLAN.md --file docs/API.md` |
| See and switch tab groups | `filemark group list --json`, `filemark group open Review` |
| Close a tab | `filemark tab close docs/PLAN.md --json`. It does not ask about unsaved text: that text stays kept, and `unsavedKept` names each closed file that has some |
| See the open tabs | `filemark tab list --json` (each tab has `group` and `side`; Help, Settings, Keyboard shortcuts and settings.jsonc have their name in `page`) |
| Show a file for a quick look, or keep a tab at the left | `filemark tab show docs/NOTES.md --preview`, `filemark tab pin docs/PLAN.md` |
| Show two files side by side | `filemark open docs/API.md --side --background`, then `filemark side show --json`; `filemark side together on` scrolls them together |
| Files that changed since the user last read them | `filemark file unread --json`, `filemark file mark-read docs/API.md` |
| Fold or unfold sections of the shown file | `filemark fold list docs/PLAN.md`, `filemark fold close docs/PLAN.md "Build order"` |
| Go back or forward through the files and places the shown tab group showed | `filemark tab back`, `filemark tab forward` |
| Read the user's notes | `filemark review notes docs/PLAN.md --json` |
| Compare saved revisions of a file | `filemark revision list docs/PLAN.md --json`, `filemark revision diff docs/PLAN.md` |
| Scroll the window, or see which lines are in sight | `filemark view scroll "Build order"`, `filemark view show --json` (`line` to `lastLine`) |
| See or change what the window shows | `filemark view show --json`, `filemark view set mode raw`, `filemark view set breadcrumbs off`, `filemark view set sidebar-width 300`, `filemark side share 60`, `filemark folder expand ./docs` |
| Read or change a setting | `filemark settings list --json`, `filemark settings set theme.mode dark`; the shared ones are kept in one file, `filemark settings path`, checked with `filemark settings check`; a project's own value (`--project`) is kept with the project, not in that file |
| How to do something in the app, by mouse, key or command | `filemark guide list group`, `filemark guide show tabs-groups-and-sides`; one line per feature: `filemark features group`; show the guide to the user: `filemark window help tabs-groups-and-sides --background` |
| Save the diagrams, charts and pictures of a file as image files | `filemark export images docs/PLAN.md --out pictures --json`; `--format svg` for vectors, `--only diagrams` for one kind |
| Give the user a file without changing what they see (a summary you wrote) | `filemark tab add docs/SUMMARY.md`, then tell them |
| Which key does what, or change a key | `filemark shortcuts tab --json`; keys are settings: `filemark settings get shortcuts.toggle-raw`, changed with `settings set` |
| Make, rename, move, copy or delete files | `filemark file new docs/IDEAS.md --text "# Ideas"`, `filemark file rename docs/IDEAS.md PLANS.md`, `filemark file move docs/PLANS.md notes`, `filemark file delete docs/OLD.md`; open tabs, stars and notes follow a rename or move. **Links in other documents do not**, unless you add `--update-links` (or run `filemark links update OLD NEW` afterwards); `filemark file undo` takes back the last one, a delete and changed links too |
| Replace a file's text | Text on stdin: `filemark file write docs/PLAN.md --json`. It refuses while the user has unsaved text for the file (`filemark file unsaved --json` lists them): ask before you add `--force` |
| Anything else the app can do | `filemark commands --json`, then `filemark run next-tab` |
| Use the window itself: read what it shows, click, type, drag, press keys, take a picture | `filemark ui snapshot --project site`, then `filemark ui click REF`; playbook drive-the-window |

## Playbooks

Step by step for the common jobs. Read one by its name, like `filemark skills get show-a-document`.

- [show-a-document](playbooks/show-a-document.md): show the user a file, at the right place, without stealing the screen; side by side, preview and pinned tabs, folds.
- [set-up-a-project](playbooks/set-up-a-project.md): make a project from folders, one tab group per topic, lock a group.
- [review-with-notes](playbooks/review-with-notes.md): read the user's notes on a file, answer them, compare revisions.
- [ask-for-review](playbooks/ask-for-review.md): ask for a review, go on working, read and answer the notes, see what was rejected, check documents.
- [find-and-read](playbooks/find-and-read.md): search, read headings and text, list tasks, check links, see what changed since the user read it.
- [change-settings](playbooks/change-settings.md): change a setting with a command or in settings.jsonc, check the file, values one project keeps for itself.
- [drive-the-window](playbooks/drive-the-window.md): read what a window shows as text, click, type, press keys and take pictures, without taking the screen.

The full command reference: [cli](references/cli.md) (`filemark skills get cli`).

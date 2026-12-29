# Playbook: show the user a document

**Intent:** "show me the plan", "open it in Filemark at the build order part", "put the API doc in front of me", "open these three files for me".

## Steps

1. **Check the file is in a project.**

   ```bash
   filemark file show docs/PLAN.md --json
   ```

   `data.project` is the project that holds it. If it fails with `not_found`, its folder is in no project yet. Add the folder without opening a window:

   ```bash
   filemark project add docs --name Site --no-open
   ```

   To put just this file in a project that is there already: `filemark folder add docs/PLAN.md --project Site`.

2. **Pick the place.** A line when you know it; else a heading. `file headings` lists them:

   ```bash
   filemark file headings docs/PLAN.md --json
   ```

3. **Open it there, in the background.**

   ```bash
   filemark open docs/PLAN.md:120 --background
   filemark open docs/PLAN.md --heading "Build order" --background
   filemark open docs/PLAN.md#build-order --background
   ```

   A heading matches its text or its link name (`build-order`); when none does, the file still opens at the top and the command fails with a list of the headings. A line past the end opens at the last line with exit 0: the answer says `Line 999 is not in the file, which has 49 lines`, and `--json` has `missed: {line, lines}`. `open` also takes what a link takes: `FILE#heading`, `FILE#L12`, a `file://` URL. Leave `--background` out only when the user asked to see it now: then the window comes to the front.

   If the user is reviewing another file in that window, ask first: their notes on it are lost when the window shows another file.

4. **Check it is shown.** The answer says `Opened … in Site`. With `--json`, `data.shown` is `true` once the window confirmed it. If it is `false`, the window was slow: `filemark tab list Site --json` shows the file with `active: true` when it is there. To see which lines are in sight, and to scroll further:

   ```bash
   filemark view show --project Site --json
   filemark view scroll page-down --project Site
   ```

   `line` to `lastLine` is the range in sight (both null in the GitHub view); after `open FILE:120`, 120 falls inside it.

5. **Tell the user** where it is: the project and the line or heading. Don't paste the file into the chat.

## Several files

Each `open` adds a tab to the group that is shown now; the last one opened is the one shown.

```bash
filemark open docs/PLAN.md --background
filemark open docs/API.md --background
```

To keep them apart from the user's own tabs, put them in a group of their own. The new group becomes the shown one; the user's tabs stay in their group.

```bash
filemark group add "API review" --file docs/PLAN.md --file docs/API.md --project Site
```

Or open a file straight into an existing group: `filemark open docs/API.md --group "API review" --background`. This **switches** the window to that group.

To give the user a file without changing what they see (no other file, no other group), add it as a tab:

```bash
filemark tab add docs/API.md
filemark tab add docs/API.md --group "API review"
```

The tab goes at the end of the shown group, or of `--group`; the window keeps showing what it showed. The file must exist. A locked group takes the tab only while the window shows it, and keeps it only after `filemark group save` (the answer says `Not saved`, and `--json` has `unsaved: true`); otherwise the command is refused and says what to run first.

## Side by side

The window can show two sides, each with its own tabs. Commands act on the active side.

```bash
filemark open docs/API.md --side --background
filemark side show --project Site --json
filemark side focus left --project Site
filemark side together on --project Site
filemark view scroll "Build order" --project Site
filemark view show --side --project Site --json
filemark view set mode raw --project Site
filemark side move --project Site
filemark side close --project Site
```

The `side` commands take the project like other window commands: `--project Site`, or left out when you are inside one of its folders.

- `open FILE --side` shows the file on the other side, and opens that side when there is only one. `side open` shows the current file on both sides.
- `side focus` makes the other side (or `left` / `right`) the active one.
- `side together on` scrolls both sides together: the side the user scrolls leads, headings both files have line up, else the same share of each file. The other side also follows jumps: contents, go to heading, find next, a `[[link]]` to a heading, and back or forward within the same file. Switching tabs or reloading keeps each side's own place.
- `view scroll WHERE` scrolls the active side, or the other one with `--side`: `top`, `bottom`, `page-up`, `page-down`, a line number, or a heading's text. It answers like `view show` once the scroll has ended. To prove the sides moved together, read the other side with `view show --side` (it does not change the active side). It starts off and is kept with the two sides.
- Each file has its own view, and it can differ on the two sides. `view set mode raw|rendered|github` changes the file shown on the **active** side only, and no other file; for the other, run `side focus` first. `side show` prints `(raw view)` or `(github view)` after a side; `--json` has `left.view`, `right.view` and `together`.
- `side move` moves the shown tab to the other side. A preview tab moved this way becomes a normal tab; a pinned tab stays pinned. When it was the last tab of its side, that side closes.
- `side close` closes the side that is **not** active. Its tabs move to the active side, after that side's own tabs: pinned ones stay pinned, a preview tab becomes a normal one, a file open on both sides becomes one tab, and the shown file does not change.
- `side show` works with the window closed; the others need it open. In `--json`, `hidden` names a side the window has no room to show; it keeps its tabs.

## Preview and pinned tabs

```bash
filemark tab show docs/NOTES.md --preview
filemark open docs/PLAN.md --background
filemark tab pin docs/PLAN.md
filemark tab unpin docs/PLAN.md
```

- `tab show FILE --preview` shows any file of the project in the preview tab, which the next preview replaces. Use it for a quick look so you don't pile up tabs. Without `--preview`, `tab show` only switches to a file that is already a tab.
- Locking or saving a group keeps the preview tab, as a normal tab. A preview opened later in a locked group is not saved with it.
- `tab pin` keeps a tab at the left, and "close others" and "close all" keep it. Both work with the window closed; the file must be a tab of the shown group.
- A pin belongs to the tab in its group: the same file in another group is not pinned there. Switching to another group and back keeps the pin, but a **locked** group goes back to its saved tabs and pins, so a pin made there is lost unless you `group save` it.
- In `tab list --json` each tab has `pinned` and `preview`.

## Fold sections

The window must show the file on its active side, in the rendered or GitHub view (the raw view has no sections). When it does not, the error says what to run (`filemark open docs/PLAN.md --background`, or `filemark side focus`). A section is a heading and what follows it. Folds are kept for each file.

```bash
filemark fold list docs/PLAN.md
filemark fold close docs/PLAN.md "Build order"
filemark fold close docs/PLAN.md 3
filemark fold open docs/PLAN.md
```

Name a section by its number in `fold list` or by its heading. Left out, all sections fold or unfold.

## Save its diagrams as images

```bash
filemark export images docs/PLAN.md --out pictures --json
filemark export images docs/PLAN.md --out pictures --format svg --only diagrams,charts
```

Every diagram, chart and picture of the file becomes its own file, named after its title or the heading above it. Use it to put a diagram in a message or to look at how it is drawn. The user's window does not change, and the file does not have to be in a project. `files` lists what was written; read `skipped` too: it says which image could not be saved and why, and the exit code is still 0. A name that is taken gets a number; `--replace` writes over it instead.

## Notes

- `open` on a folder adds it as a project and opens its window.
- A file of a kind Filemark can't show fails with `not_supported`.

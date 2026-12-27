# Edit and organise files

Write in the same tab you read in, and make, rename, move and delete files in the sidebar. Nothing is overwritten by surprise.

## Edit a file

1. Press `⌘E`, or click the pencil at the top.
2. Type. A dot on the tab shows text that is not saved yet.
3. Press `⌘S` to save. `⌥⌘S` saves every file.
4. Press `⌘E` again to read.

`⇧⌘E` shows the text and its page next to each other. The editor is the one from VS Code: `F1` lists all it can do.

```bash
filemark file edit docs/plan.md
filemark file edit docs/plan.md --preview
filemark file edit docs/plan.md --off
filemark file save docs/plan.md
filemark file revert docs/plan.md
```

To write a file from the terminal, send its text on standard input:

```bash
echo "# Ideas" | filemark file write docs/ideas.md --create
```

## Unsaved text is kept

Text you typed is kept while you type. After a quit or a crash it is back, with its dot, when the project opens. To save by itself, turn on auto save in Settings › **Editor**.

```bash
filemark file unsaved
filemark settings set editor.auto-save pause
```

## When a file changes while you edit it

A bar above the text says so. Compare both, use the text from the disk, or keep yours. Your text is never thrown away without asking.

## Compare

1. Right-click a file in the sidebar and choose **Select for Compare**.
2. Right-click another file and choose **Compare with** its name.

```bash
filemark file compare docs/plan.md docs/plan-old.md
filemark file compare docs/plan.md
```

With one file, it compares your unsaved text with the file on disk.

## Make, rename, move and copy files

Right-click a file, a folder or the empty part of the sidebar. Drag rows onto a folder to move them; hold `⌥` to copy. Typing `plans/2026/notes.md` as a name makes the folders on the way.

```bash
filemark file new docs/ideas.md --text "# Ideas"
filemark file mkdir docs/drafts
filemark file rename docs/ideas.md plans.md
filemark file move docs/plans.md docs/drafts --update-links
filemark file copy docs/plan.md docs/drafts
filemark file duplicate docs/plan.md
filemark file undo
filemark file redo
```

When other documents link to a file you moved in the window, Filemark asks before it changes those links. The commands leave links as they are, unless you add `--update-links`. See [Links](./links.md).

## Delete

**Delete** in the menu moves a file to the Mac's Trash and asks first. To get it back, use **Put Back** in the Trash.

```bash
filemark file delete docs/old.md
filemark file delete docs/drafts --recursive
```

The command does not ask. `file undo` brings the file back from the Trash while it is there unchanged and its name is free; otherwise it says where the file is.

A deleted file's tabs close; one with unsaved text stays, struck through, and saving writes the file again. See [When a file is deleted](./tabs-groups-and-sides.md#when-a-file-is-deleted).

## See every file

The sidebar lists documents only. Choose **Show all files in the sidebar** in the command palette to see the rest. Any text file opens in the editor. Right-click a file to open it in another app, or its folder in Terminal.

```bash
filemark file show-all
filemark file show-all --off
filemark file open-with docs/table.xlsx
filemark file terminal docs
```

## Good to know

- A name that is taken is refused. A pasted or duplicated file gets " copy" in its name.
- Nothing outside the project's folders can be changed.
- A file that is not UTF-8 text, or is too large, opens for reading only and says why.
- To delete without the question, turn off `sidebar.ask-before-trash` in the [settings](./settings.md).

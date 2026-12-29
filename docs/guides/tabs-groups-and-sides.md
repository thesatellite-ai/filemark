# Tabs, groups and two sides

Keep the files you work with open, sort them into groups by job, and read two of them next to each other.

## Tabs

- Click a file once for a **preview tab** (slanted name). The next click uses the same tab. Double-click to keep it.
- Right-click a tab and choose **Pin** to keep it small at the left. Close others leaves it open.
- `⌘W` closes a tab, `⇧⌘T` brings it back.
- `]` and `[` go to the next tab and the one before. `⌃Tab` goes back to the tab you used before.
- Drag a tab to move it.

```bash
filemark tab list
filemark tab show docs/plan.md --preview
filemark tab add docs/summary.md
filemark tab pin docs/plan.md
filemark tab unpin docs/plan.md
filemark tab next
filemark tab previous
filemark tab move docs/plan.md --position 1
filemark tab close --others docs/plan.md
filemark tab reopen
```

`tab add` opens a file without changing what the window shows.

## When a file is deleted

When a file is deleted, from Filemark, the `filemark` command, Finder or a script, its tabs close, as in VS Code: in every group, on both sides, pinned tabs too, and compare tabs that show it.

- Filemark waits a moment first. A file that comes back by then keeps its tab: many apps save by deleting the file and writing it again, and so does `git checkout`.
- A tab with unsaved text stays open, with its name struck through. Save it to write the file again.
- A file renamed or moved in Filemark keeps its tab under the new name.
- A folder that can't be reached, such as an unplugged disk or a project folder that moved, closes no tabs. They show the file again when the folder is back.
- A locked group keeps the file in its saved tabs, since the file may come back (another branch, the Trash).
- `⇧⌘T` opens a closed tab again once the file is back. If it is still gone, Filemark says so.

To keep such tabs open instead, with a note that the file is gone:

```bash
filemark settings set sidebar.close-deleted-tabs off
```

## Tab groups

A group is a named set of tabs, for example one for each job. Every project starts with the group **Default**.

1. Click the group's name, left of the tabs.
2. Choose **New group…** and type a name.
3. Open files. They go into the group you see.

`⌃1` to `⌃9` show group 1 to 9. If `⌃1` does nothing, your Mac uses it to switch desktops: use `⌥⌘1` instead.

To move or copy a tab, right-click it and pick a group under **Move to group** or **Copy to group**.

```bash
filemark group list
filemark group add Review --file docs/plan.md --file docs/risks.md
filemark group open Review
filemark group show Review
filemark group rename Review "Old review"
filemark group move "Old review" 2
filemark group remove "Old review"
filemark tab move docs/plan.md --group Research
filemark tab copy docs/plan.md --group Research
```

## Lock a group

A locked group goes back to its saved tabs each time you open it. You can still open and close files in it.

Open the group, click its name and choose **Lock this group**. To change what it keeps, open the files you want and choose **Save these tabs to the group**.

```bash
filemark group lock Research
filemark group save
filemark group unlock Research
```

**Default** can't be locked, renamed, moved or deleted.

## Two sides

1. Press `⌘\` to show the file on a second side.
2. Click a side to make it active. Files you open go there.
3. Drag the line between the sides to share the width.

You can also drag a tab onto the other side. `⌥⌘\` goes to the other side. Each file has its own view, and it can differ on the two sides, so one file can be drawn on the left and raw on the right.

To scroll both together, choose **View › Scroll the Sides Together**. Headings that both files have line up.

```bash
filemark open docs/api.md --side
filemark side open
filemark side show
filemark side focus left
filemark side move
filemark side share 60
filemark side together on
filemark view scroll "Error codes" --side
filemark view set mode raw
filemark side close
```

`side share 60` gives the left side 60 percent. `view set mode` changes the file shown on the active side; `view scroll` with `--side` scrolls the other one.

## Back and forward

`⌘[` returns to the file and the place you came from, `⌘]` goes forward again.

```bash
filemark tab back
filemark tab forward
```

## Good to know

- Tabs, groups and your place in each file come back after a restart.
- In a narrow window only the active side shows, with a line to show the other.
- A tab with unsaved text asks before it closes. The command line does not ask: it keeps the text, and `filemark file unsaved` lists it.

# Find and search

Go to a file, a heading or a line by typing a few letters, or look for text in one file, one folder, one project or all of them.

## Go to a file

1. Press `⌘P`.
2. Type a part of the name. Press `Enter`.

In the same box:

| Type | To go to |
|---|---|
| `:40` | line 40 of the shown file |
| `@` | a heading of the shown file |
| `>` | a command |

```bash
filemark open docs/plan.md --heading Risks
filemark file headings docs/plan.md
```

## Find in the page you read

1. Press `⌘F` and type.
2. Press `⌘G` for the next match and `⇧⌘G` for the one before.
3. Press `Esc` to close the bar, also when you have clicked in the page after a search.

It works in every view, also in tables, JSON and code, and opens folded parts that hold a match.

```bash
filemark find docs/plan.md "last frost"
filemark find docs/plan.md frost --word --json
```

## Search all files

- **Quick:** press `⌘K` and type. Type `@` first to pick a folder to search in.
- **With every line:** press `⇧⌘F` for the search panel. It lists each matching line, grouped by file. Click a line to go there. `F4` and `⇧F4` step through the results.

The panel can match capitals, whole words or a regular expression. It can search only some file types, leave folders out, or search all projects.

An accented letter is found however it is stored: `Résumé` finds a file name or text with the accents as separate marks too. This holds for search, quick open, find in a file and the filters.

```bash
filemark search "last frost"
filemark search frost --type md --exclude archive
filemark search frost --all
filemark search "v[0-9]+" --regex --json
```

## Search in one folder

Point at a folder in the sidebar and click the search button, or right-click it and choose **Search in this folder**.

```bash
filemark search frost --folder ./docs/plans
```

Add `--show` to see the results in the window's search panel too.

## Filter the sidebar

Press `/`, or point at a folder's name and click the filter button. Only files whose names fit what you type stay in view. This changes nothing but the list you see.

## Good to know

- A match never crosses a line break.
- The command stops after 50 results. The end says how many there are; `--limit 200` shows more.
- `find` reads the file as it is on disk. The page can count fewer matches, because it does not show markdown signs.
- `search` and `find` read files up to 16 MB. A larger file is named under "Not searched"; `find` says it is too large. The find bar (`⌘F`) works in any file the window shows.

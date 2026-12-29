# Read documents

Choose how a file is shown, hide what you don't need, and work with tables, diagrams and data.

## Rendered, raw or as on GitHub

Use the view buttons at the top right, or press `R` for the raw text and `R` again to go back. Each file keeps its own view, also after a restart. A file you have not switched is rendered.

```bash
filemark view set mode raw
filemark view set mode github
filemark view set mode rendered
filemark view show
```

## Move through a long file

- The list at the right shows the headings and marks where you are. `\` hides it.
- Click the arrow left of a heading to fold its section. `⌥⌘[` folds the section you read, `⌥⌘]` opens it.
- The line above the document shows folder, file and heading. Click a part for a list of its neighbours.

```bash
filemark fold list docs/plan.md
filemark fold close docs/plan.md "Open questions"
filemark fold open docs/plan.md
filemark view scroll "Build order"
filemark view set contents off
filemark view set breadcrumbs off
```

## Hide the rest

- `⌘B` hides the sidebar. Drag its edge to change its width.
- To find the shown file in the sidebar, right-click its tab and choose **Reveal in Explorer View**, or click the target button at the top right.
- `⇧F` is reading mode: only the tabs and the document.
- `F` hides all bars. Press it again to bring them back.
- `⌘=` and `⌘-` make the whole window bigger or smaller, `⌘0` resets it.

```bash
filemark view set sidebar off
filemark view set sidebar-width 300
filemark view set reading on
filemark view set zoom 120
filemark view set folders collapsed
filemark files
filemark folder expand ./docs
filemark folder collapse ./docs
```

`filemark files` prints the sidebar's list.

## Stars and recent files

Click the star at the top to keep a file at the top of the sidebar. Files you read show under Recent.

```bash
filemark file star docs/plan.md
filemark file starred
filemark file recent
filemark file unstar docs/plan.md
```

## Copy a file or open it elsewhere

Right-click a file in the sidebar for **Copy Path**, **Reveal in Finder**, **Open With** and **Open in Terminal**.

```bash
filemark file show docs/plan.md
filemark file text docs/plan.md
filemark file headings docs/plan.md
filemark file finder docs/plan.md
filemark file editor docs/plan.md
filemark file open-with docs/plan.md --app TextEdit
filemark file terminal docs
```

`filemark file link docs/plan.md` prints a link to the Filemark web playground. The link holds the whole text of the file, so give it only to people who may read it.

## Tables, JSON, charts and diagrams

- **CSV and TSV** files show as a table. Click a column's name to sort, press `/` to search. The buttons above it copy or save the table.
- **JSON** shows as a tree you can open and close.
- **SQL, Prisma and DBML** show their tables and how they connect.
- **Mermaid** diagrams, mind maps and charts in a markdown file are drawn. Use the buttons on them to zoom, copy or see them full size.

Help › **Writing documents** shows the text behind each of these, ready to copy.

## Good to know

- Sorting, filtering and zooming change only what you see, never the file.
- Every file shows an icon and colour for its type (Markdown blue, JSON amber, CSV green, SQL cyan, and so on), in the sidebar, tabs, quick open, search and breadcrumbs. The colours change with the theme.
- To hide a kind of file from all projects, turn it off in Settings › **File formats**.
- When a file changes while you read it, your line stays where it is and the new text lights up for a moment.

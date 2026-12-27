# Links

Click from document to document, see which links lead nowhere, and keep links right when you move a file.

## Follow a link

| Do this | To open the file |
|---|---|
| Click | in this tab |
| `⌘`-click or middle click | in a new tab, and stay here |
| `⌥⌘`-click | on the other side |

A link can point to a heading (`plan.md#risks`) or a line. It works between folders of a project, and into other projects. Rest the pointer on a link to see the start of the file. `⌘[` goes back.

## Wiki links

`[[Plan]]` links to the file named Plan, whatever its folder or ending. `[[Plan#Risks]]` goes to a heading, and `[[Plan|the plan]]` shows other words. When several files have the name, you pick one.

## Links between files, from the command line

```bash
filemark file links docs/plan.md
filemark file links docs/plan.md --from
```

The first prints the links in the file, the second the files that link to it. To show those in a document, write `<Backlinks></Backlinks>` in it.

## Find broken links

A link to nothing is red with a dashed line. Point at it to see what is missing.

```bash
filemark links check
```

It exits with 1 when it finds a broken link, like `filemark check`. This looks at links only. [Check documents](./check-documents.md) finds more, and is what you want most of the time.

## Move a file and keep its links

1. Rename or move the file in the sidebar.
2. Filemark lists the links in other documents that point at the old place.
3. Click **Update links**, or leave them as they are.

The commands `file rename` and `file move` change the links only with `--update-links`. `file undo` puts those links back too, in each document nobody changed since, and lists the links that stay.

If you moved it in Finder or a shell, or left that option out, tell Filemark afterwards:

```bash
filemark links update docs/plan.md docs/archive/plan.md --dry-run
filemark links update docs/plan.md docs/archive/plan.md
```

`--dry-run` only shows what would change.

## Good to know

- Each link keeps its style: relative, from the top, without `.md`, or a wiki link.
- A document with unsaved text is left alone, and the list says so.
- Web links open in your browser and are not checked.
- A link finds a file whose name has accents however either of them stores them.

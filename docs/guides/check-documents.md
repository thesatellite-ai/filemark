# Check documents

Find what a reader would see broken, before the reader does.

## Check

- **One file:** open the command palette (`⇧⌘P`) and choose **Check this document**.
- **The whole project:** choose **Check all documents**.

Each problem has its file, its line and a reason. Click it to go there, then **Check again** after you fixed it.

```bash
filemark check docs/plan.md
filemark check docs
filemark check --project Garden --json
```

## What it finds

| Kind | Example |
|---|---|
| Links | a link to a file or heading that is not there |
| Pictures | a picture that is not there |
| Diagrams | a mermaid diagram that can't be drawn |
| Blocks | an unknown component, a tag that is never closed or lacks an empty line; also HTML's own tags such as `<details>` or `<a>`, but not those HTML lets you leave open, such as `<li>`, `<p>` or `<br>` |
| Code and front matter | a block that never ends |
| Tables | a table that shows as plain text |
| Tasks | a task id used twice, or one that is missing; a label written the way of another tool, such as `due:2026-12-20` (write `~2026-12-20`) or `~3h` (an estimate is `&3h`) |

## Use it in a script

The command ends with `0` when all is well and `1` when it finds something or skips a document:

```bash
filemark check docs && echo "ready to send"
```

The app does not have to run.

## Good to know

- Web links are not tried.
- A document over 16 MB is not read. It is named under "Not checked" (`skipped` in `--json`), and the command ends with `1`.
- In a folder [from GitHub](./github.md) that has only a part of a repository, links to the rest of that repository are not called broken.
- A diagram that reads well but fails while it is laid out is not found.

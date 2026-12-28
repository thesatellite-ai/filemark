# Export images

Save the diagrams, charts and pictures of a document as image files, one at a time or all at once.

## One image

- **A diagram:** click **Export** in its toolbar, then **Save as SVG**, **Save as PNG** or **Copy PNG**.
- **A chart:** point at it and use the export button that shows.
- **A picture:** point at it and click **Save picture**. It keeps its own format.

## All images of a page

1. Open the file's ⋯ menu.
2. Choose **Export all images**, as PNG or SVG.
3. Pick a folder. In Chrome you get one zip instead.

**File › Export all images as PNG…** and the command palette do the same.

```bash
filemark export images docs/plan.md
filemark export images docs/plan.md --format svg --out ./pictures
filemark export images docs/plan.md --only diagrams --json
```

Without `--out` the images go to a folder named after the file, `plan-images`, where you are. The app does not have to run.

## Good to know

- A name that is taken gets a number. Add `--replace` to write over it.
- PNG is best for sending, SVG for editing or printing.
- Other apps can draw the text of an SVG a little differently, for example without italics. If it looks wrong there, save a PNG.
- An image that can't be drawn or found is skipped, and the end says which.
- A picture the document shows is saved at any size, even a tiny one. A picture of 32 × 32 pixels or less that the document does not name itself (an icon a part of the page adds) is skipped, and the end lists it with its size. Emoji are never saved.

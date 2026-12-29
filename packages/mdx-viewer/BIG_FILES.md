# Big Markdown files

How the viewer opens a Markdown file of several megabytes quickly and keeps the window usable while it does. It covers why it works this way, what was measured, and what to check when you change it.

Each claim is marked:

- **[measured]**: we ran it and give the number.
- **[source]**: read in code or in a linked page.
- **[judgement]**: our opinion, with the reason.

## The problem

Before this change, the viewer read and drew the whole file on the page's own thread. In Filemark Desktop, a 5 MB Markdown file showed its first screen after about 0.2 s, but then the window froze for up to 26 s at a time, and the whole file was ready only after 61 s. A 5 MB file with 75,000 task lines was ready after 82 s and froze for up to 73 s **[measured]** (see Findings for the machine).

Most of that time went into three things, each on the page's thread:

- reading the Markdown into a tree (about 2 s per MB);
- turning the tree into React elements;
- laying out every block at once.

## From file to screen

Files below 500,000 characters (`SECTIONS_FROM_CHARS` in `src/SectionedBody.tsx`) take the old path, unchanged: `MDXViewer` draws the whole body with ReactMarkdown. Files of 500,000 characters or more take these steps:

1. **First part, on the page.** `src/firstPart.ts` cuts about the first 30,000 characters (`FIRST_PART_CHARS`).
   - It cuts at the start of a line, never inside a code fence.
   - It prefers to cut before a heading, then at a blank line.
   - `SectionedBody` reads that part with ReactMarkdown and the same plugins (`src/pipeline.ts`), so the first screen shows at once.
   - A box of about the height of the rest of the file follows it, so the scroll bar is about right from the start. A reader who is in that box already sees a small piece of the text there (`src/UnreadRest.tsx`, "A place not read yet").
2. **Whole file, in a worker.** `src/read.worker.ts` runs `readSections` (`src/readSections.ts`). It reads the **whole** text into one tree with the viewer's own plugins, then splits the finished tree into sections.
   - It posts a `plan` first: section ranges, lines, ids and headings.
   - Then it posts one `section` message per section: the nodes, plus that section's text as find in page sees it.
   - `src/readClient.ts` starts the worker. It waits up to 10 s for the worker's ready message (`READY_MS`). If no worker can start (for example, a page's rules block it), it reads on the page instead. That is slower, but nothing is missing.
3. **Swap.** When every section has arrived, `SectionedBody` swaps the read version in.
   - Section 0 is the first part. Its DOM is kept, not drawn again.
   - Every other section is an empty box of about its height (`data-fv-undrawn`). The box holds the section's plain text in a child with `hidden="until-found"`.
4. **Draw near the screen.** An IntersectionObserver marks the boxes within one screen above or below the view (`NEAR`).
   - One section is drawn per animation frame (`pump`). The nodes become React elements in `src/sectionElements.ts`.
   - A drawn section stays drawn.
5. **Keep the place.** Before each draw, `notePlace` records the first drawn block on screen (`placeOf`). After the draw, `keepPlace` scrolls by however far that block moved.
   - A reader at the very end stays at the end (`endSince`, `stickToEnd`).

Tasks are read the same way: `readTasksOffPage` in `src/readClient.ts` reads them in a worker for texts of 500,000 characters or more. The host's task list and the viewer share one request.

## Split rules

- A section is whole top-level blocks of the read tree, closed once it holds about 30,000 characters (`SECTION_CHARS`) **[source]**.
- A list longer than two sections is split between its items (`splitList`).
  - Each part is a list of the same kind.
  - A numbered part starts at its first item's number.
  - The parts carry `data-fv-list-cut` / `data-fv-list-cont`, and the style sheet removes the gap between them, so the parts look like one list.
- Nodes the plugins add without a source position (the footnote list at the end) go with the section before them.
- A table, a code block, a block quote or an HTML block is never cut: it is one top-level block.
- Lines: each section records `lineFrom` / `lineTo` from the tree's positions. `data-line` marks come from the whole-file read, so they are the file's real lines.

### Links, footnotes and ids

The worker reads the whole file once, then splits the tree that was read. So these are always those of the whole document:

- link reference definitions (`[x]: url` near the end, used near the start);
- footnote numbers and back links;
- heading ids, including the `-1`, `-2` added to repeated headings;
- lines.

None of these is worked out per section. `src/readSections.test.ts` proves it **[measured]**:

- For the repo's own Markdown files at three sizes, and for 2,000 made-up documents, the sections joined together give the same HTML as reading the file whole.
- It has cases for split lists, references defined after their use, and footnotes.

Every id the file has, drawn or not, is listed per section (`ids` in the plan). Hosts ask for them with `sectionIds()` (`@filemark/core`, `IDS_EVENT`). Example: marking broken `#links` must not draw the whole document just to see whether an id exists.

## The "make sure drawn" path

Anything that looks for a place in the document first calls `drawTo(root, target)` from `@filemark/core` (`packages/viewer-core/src/sections.ts`). It draws the section that holds the target before it returns. Before the read is done, the target is kept as a pending lookup and done once the read arrives.

**`drawTo` answers whether the target is in the page.** It returns false when the document is still being read and the target is past its first part. Then the caller must not take the nearest block it can find: that is the last block of the first part, and scrolling there counts as the reader moving, which drops the body's own pending jump. The caller does nothing (the body jumps once the read is done), or waits with `whenRead(root)` and looks again. This was a real fault: `open tasks-5mb.md:60000` from another tab stopped at lines 412–441 and stayed there.

Targets: `{ id }`, `{ line }`, `{ node }`, `{ top }` (a scroll position) and `{ all }`.

| Feature | Where | Target |
|---|---|---|
| Heading links, `#id` links, footnotes | `MDXViewer.tsx` (contents list, in-page links), `SectionedBody` `onLink`, desktop `links.ts`, `reading/folds.ts`, `commands.ts` | `id` |
| `file.md:LINE`, a heading, a search hit | extension and desktop `sourceTarget.ts` (null when not there yet) and `shell/Viewer.tsx` (waits with `whenRead`, then looks again), VS Code `scrollSync.ts` (the same) | `line` or `id` |
| A note added at a line (`note add`) | desktop `requests/content.ts` `anchorAt` waits with `whenRead` | `line` |
| Tasks panel click | extension `shell/Viewer.tsx`, desktop `projectTasks.ts` | `line` |
| Notes | extension `notes/NotesContext.tsx` (waits with `whenRead`, then builds its ranges again) | `node` |
| Scroll position kept on reload, history, a tab shown again | host `ViewerScroll` (`drawBlocksTo`), desktop `history.tsx` | `top`, then the reading place (below) |
| Side by side, the lines in sight | desktop `sideView.ts`, `editor/place.ts` | `whenRead`, then a second lookup |
| Find in page (desktop) | `find/findInPage.ts` waits with `whenRead`; rows come from `FIND_ROWS_EVENT` and are drawn by `reveal` | each section's text |
| Browser find (extension, VS Code) | `hidden="until-found"` on each box; `beforematch` draws it | browser |
| Export all images | `viewer-core/images/page.ts` `drawEverything` waits with `stillDrawing` (up to 120 s) | `all` |
| Print | `SectionedBody` on `beforeprint` | every section |
| Copy | `SectionedBody` on `copy`: the sections the selection crosses | those sections |
| Ticking a task | `TaskCheckbox.tsx` and VS Code `App.tsx` ignore boxes in an old version (`inStaleVersion`) | n/a |

**Live reload.** When the file changes, the version on screen stays, marked with `data-fv-stale` and `aria-busy`, until the new one is completely read. Then it is swapped in with the same sections drawn. While it is stale, its task boxes do nothing, because their lines belong to the old text. So an edit during the read never shows mixed content, and a tick always lands on the right line.

## Size limit and the proof

- `SECTIONS_FROM_CHARS = 500_000`. Below it, the drawing does not change: same code path, same HTML.
- The same limit is used for reading tasks off the page (`TASKS_OFF_PAGE_FROM_CHARS`).
- The proof that sections give the same document is `src/readSections.test.ts` (above). Run it with `pnpm exec vitest run` in this package.

## Drawing, measuring and keeping sections

- **Height of a box not drawn yet:** characters × pixels per character.
  - The guess starts at 0.5 px (`GUESS_PX_PER_CHAR`).
  - It is updated from every drawn section, measured in the layout effect from the top of its first block to the bottom of its last (`sectionRect`). A Range over the section's contents gave the same height but took 36.7 s in one call on a section of about 1,900 headings **[measured]**.
- **One section per frame.** Each section is about 30,000 characters and draws well under one frame budget of 200 ms **[judgement]**.
- **No drawing during a jump.** A scroll with no wheel, key or pointer input just before it is a jump (a link, a line, a search hit). Nothing is drawn until the page has been still for 120 ms (`SETTLE_MS`, `INPUT_MS`). A draw moves the page, and the place keeping would stop a smooth scroll half way.
- **Drawn sections stay drawn.** See "Why this method".

### Keeping the place

Things that move the page under the reader:

- a box drawn above the screen (it becomes blocks of another height);
- the read version swapped in for the first part;
- a live reload;
- a picture or a diagram that grows late.

Before each of these, `placeOf` notes the first drawn block on screen and how far from the top it is. After it, `keepPlace` scrolls by however far that block moved. If the block is gone, the place is kept as the same share of its section.

- A reader at the very end stays at the end (`endSince`, `stickToEnd`). Our own move to the end is not taken as the reader's (`ownTop`), so a jump that starts from the end is not pulled back.
- **A lookup that waited for the read** (a saved place restored on open, a link, a line) is done when the read arrives, unless the reader has moved the page since it was asked for (`pendingAt` against `movedAt`).
  - Example: a saved place restored on open, then a jump to the end before the read is done, ends at the end.
- **The reading place, by block.** Hosts keep a document's place as a scroll position. Before the read is done, everything past the first part is one box, so that position cannot show the same text; once read, the boxes not drawn yet have guessed heights, so it can point at another line. So the body also notes the place as a block: its line and how far from the top of the screen it was (`ReadingPlace`), once the scrolling stops and only when the whole file is read. It is kept per file in memory and in the host's storage, so it lasts over a restart. When the host later asks for that same scroll position (a tab shown again, history back, a reload, a restart), the body shows a piece of the text with that block where it was at once ("A place not read yet"), puts the block itself back there once the read is done, and ends the host's pinning (`SCROLL_CLAIM_EVENT`). A place inside the first part is put back at once (`restoreEarly`). A move by the reader in between wins.
  - A block can be longer than many screens. So the note also has the same place finer (`at`, `src/spot.ts`): the table row, the list item or the line of code at the top of the screen.
- **The place is noted again as the document goes** (another tab, another view), while it is still in the page: a jump followed at once by a tab switch is left before the scrolling has stopped for 250 ms, and a document can be left before it is read. Its `top` is the position at the last scroll event, because that is the one the host saved: code coloured above the reader moves the page a moment before the event for it comes.
- **Documents under the limit keep their place the same way** (`src/useWholePlace.ts`; both use `src/readingPlace.ts`). They are drawn whole, but their code gets its colours and their diagrams are drawn after the first screen, and each changes the height of the page above the reader. See "Coming back to a tab", third fault.
- **A place on a box not drawn yet.** If the block at the top of the screen is still a box (a jump has just landed there), the place is noted again a moment later, up to 20 times (`PLACE_NOTE_TRIES`), from the first block with a line inside it. Without this, `open FILE:LINE` followed by a tab switch noted no place, and the return landed elsewhere.
- **The host page itself scrolls (VS Code webview):** `scrollerOf` falls back to `document.scrollingElement`, and the window is the frame (`frameOf`, `rootOf`).

## Kept reads

The finished read of the last few long documents stays in memory (`src/keptReads.ts`), so a tab shown again, or the rendered view after the raw one, is drawn at once from it, at the place it had, instead of read again.

- **Key:** the text itself and the reading options (`howRead`: line offset, tags, glossary, wiki links). A changed file is a new text, so it is read again.
- **Limits:** at most 4 reads (`READS_KEPT`) and 16,000,000 characters of text in all (`READ_CHARS_KEPT`), the oldest going first. The newest stays however long it is. So at most about three 5 MB files, or one 10 MB file and one 5 MB file.
- **Closed tabs:** each read names its file (`placeKey`, the file's id). The hosts send the ids of the files still open in a tab whenever the tabs change (`openFilesChanged`, `OPEN_FILES_EVENT` in `@filemark/core`): the desktop from `closedTabs.ts` (both sides), the extension from `main.tsx`. The reads of the others are dropped at once.
- **Place:** a body drawn from a kept read waits up to 3 s (`PLACE_WAIT_MS`) for the host to put back its scroll position. When the host sets the same position the place was noted at, the body puts the noted block back at its height (`restorePlace`) and ends the host's pinning.
- **Test:** `src/keptReads.test.ts` (limits, newest last to go, closed tabs dropped).

**From one file to another.** From the frame in which the tab changes, the page shows the new file's own text or the sign "Opening NAME…" with its spinner, never the file before (`Viewer.tsx`, `opening.ts` in `apps/chrome-ext/src/app/shell`). Until then the old document stayed until the new one was read and drawn: 0.7 to 3.5 s under the wrong tab on a busy 4-core container **[measured]**.

- The sign fades in after 150 ms by CSS alone, so a file that opens at once shows none, and it goes on turning while the page is blocked by a long draw.
- A text of 50,000 characters or more is drawn only after that sign had its chance to be painted (`afterPaint`; at most 100 ms in a window that paints nothing).
- A shorter text seen before is kept (30 files) and drawn in the same frame as the tab change, then read again from the disk.

**The guard against a file that freezes the page** (`renderGuard.ts`). A file is noted before it is drawn and forgotten 1 s after its first part is on the page; reading the rest in the worker does not count. A page reloaded or closed within that second takes its note back, because it still answers. A page that answered nothing for 15 s (`STUCK_MS`; a 390 KB file took up to 6 s to draw in the busy container **[measured]**), or was killed, keeps it, and the file is not opened again by itself; the page then says so, with a button to open it.

**Raw and rendered.** Switching between the raw and the rendered view keeps the line at the top, on files of every size (`apps/chrome-ext/src/app/shell/viewSwitch.ts`, lines from `src/app/lineAt.ts`). `main` kept the scroll position in pixels, so on a big file the raw view opened thousands of lines away. A small raw view is plain text with one line per line height until its colours are ready; the line is found from that, and the colours keep it. A big one (next section) finds a line in its parts. A view without source lines (JSON, CSV, the GitHub view) keeps the pixels, as before.

**A tab left in one view and shown again in the other.** Each file has its own view, but it can still change while the file is not on screen: the other side has the same file in another view and becomes the active one. (Until 0.1.23 the view was one setting for all tabs, and switching it in any tab did this.) The host's scroll position fits only the view the file was left in. So `viewSwitch.ts` also notes the line at the top and the view as a file is left, and puts that line back when the file returns in the other view, but only once the host has put back the very position it was left at: another position means another place is wanted (a link to the file's top, another tab group). These notes last as long as the window, not over a restart. Test: `apps/desktop/test/renderer/leftView.test.ts`. The body of a big file puts back its own place once the file is read; it says so with `keepsPlace` in its scroll claim, so the held line is not dropped as if the reader had jumped.

## The raw view

The raw view shows a file's source. From 100,000 characters (`RAW_PARTS_FROM_CHARS` in `apps/chrome-ext/src/app/rawParts.ts`) it is drawn in parts (`shell/RawParts.tsx`); below that it is the highlighter's HTML in one block, as before. The extension and the desktop app share this code.

**Causes of the freeze [measured].**

1. The whole file was laid out as one block, then replaced by HTML with an element per coloured word: 70,542 elements at 1 MB, 700,655 at 10 MB. The highlighter already ran in a worker; reading and laying out its HTML was the cost on the page.
2. Finding the reader's line before the switch (`renderedLineAt` in `lineAt.ts`) asked every block of the rendered page where it is, which made the browser lay out each one: 3.9 s at 500 KB. It now goes from the top down, only into what is at that height.

**How it works.**

- **All of the text stays in the page**, as plain text, cut into parts of 100 to 200 whole lines with `content-visibility: auto`. The browser lays out only the parts near the screen, while find in page, select and copy see everything. A part's height is known before it is laid out: its lines times the line height; with wrapping on, a guess from its characters.
- **Colours are painted, not built.** The highlighter's worker answers with places in the text (`highlightRuns`, `ColourRuns`), only for parts within one screen of the view, two at a time. They are painted with the browser's custom highlights (`rawColours.ts`), so there are no extra elements. The colours of 60 parts are kept. Where a browser has no custom highlights the text stays plain.
- **A part knows what it starts in.** Inside a code fence the fence's opening line goes before the part when it is coloured, inside JSON the open brackets do (`RawPart.before`).
- **A very long line** (over 16,000 characters) is a part of its own, cut into pieces of 8,000, without colours.
- **Looks:** a highlight can set a colour and an underline, but no weight or slant. Bold is imitated with a text shadow of 0.4 px; next to real bold it looks almost the same, in light and dark. Italic is not shown.
- **Wrapping on or off, and another width while wrapped,** keeps the line at the top (`holdLine` in `viewSwitch.ts`, as a switch between views does): the parts above only have guessed heights, so the browser's own scroll anchoring lost 1,700 lines of a 1 MB file **[measured]**.
- **Jumps:** a part is one element for many lines, so a jump asks `sourceLineRange` for the line inside it. Without that it marks and centres the whole part.

**Why not something else.**

- *A list that removes lines off screen:* find in page, select all and copy would miss them.
- *The same HTML in parts:* still an element per coloured word for everything ever drawn; the highlights cost none **[judgement]**.
- *Always, also for small files:* they open fast already, and real bold and italic look better.

**Measured**, extension, `main` → this method, on a busy server (load about 60). The longest task on the page after the switch, elements in the raw view, and the highest memory of the page (it includes the rendered view being left):

| File | longest task | elements | memory |
|---|---:|---:|---:|
| 21 KB | under 50 ms, the same | 1,447, the same | 306 MB, the same |
| 100 KB | 92 → 56 ms | 6,790 → 40 | 368 → 355 MB |
| 250 KB | 1.8 s → 100 ms | 16,858 → 76 | 473 → 374 MB |
| 500 KB | 6.5 s → 167 ms | not counted → 137 | not measured → 521 MB |
| 1 MB | 0.83 s → 81 ms | 70,542 → 269 | 492 → 385 MB |
| 5 MB | 4.8 s → 153 ms | 350,692 → 1,278 | 2,282 → 1,099 MB |
| 10 MB | 10.9 s → 186 ms | 700,655 → 2,538 | 2,488 → 1,969 MB |

- **Scrolling**, 300 px per frame, median frame: 1 MB 33 → 17 ms, 5 MB 183 → 17 ms, 10 MB 133–400 → 17 ms.
- **Desktop**, blocked on the switch: 500 KB 440 → 147 ms, 1 MB 1.3 s → 84 ms, 5 MB 6.4 s → 182 ms, 10 MB 12.0 s → 241 ms.
- **One line of 5 MB:** switch 0.54 → 0.27 s, wrapping on 1.1–1.3 s → 0.14 s.
- **Limit:** without wrapping, the browser draws nothing wider than 33,554,432 px, so the end of a 5 MB line can't be reached sideways. `main` has the same limit.

**Tests:** `rawParts.test.ts` and `lineAt.test.ts` in `apps/chrome-ext/src/app`, `src/shiki.test.ts`, and `test/renderer/rawJump.test.ts` in the desktop app.

## Loading

While a long file is still read, or a new version of it after a change on disk:

- **A sign** near the top of the view, with a turning ring (still when the reader asks for reduced motion): "Loading the rest of this file…", or "Showing the earlier version while the new one loads…" (`.fv-reading-sign`, not printed, not found by find in page). It is the first child of the body and sticks to the top of the screen; it takes no room. No button. It was a small line at the bottom of the screen before, and was not noticed.
- **An empty part says so too:** "Loading this part of the file…" in the middle of the view, whenever the box for the rest is on the screen with no text there (`.fv-rest-wait`). When the read fails it says "This part of the file could not be read."
- **`loading`** in `filemark view show` and `filemark ui state` (true while any shown document is still read, `stillReading` in `@filemark/core`).
- **Find bar (desktop):** the count shows a `+` ("3 of 120+", or "None yet") and the bar says more may be found.
- **Everything that acts on the document waits for the read** or says so: `view scroll LINE`, `open FILE:LINE`, `note add`, `fold list/close/open` (they use the headings of the whole file, drawn or not: `sectionHeadings`, `HEADINGS_EVENT`), find.

## A place not read yet

Before the read is done, everything past the first part is one empty box. A reader who reloads the window deep in a big file, starts the app again there, or scrolls down at once, looked at a blank page until the whole file was read: 15–19 s for a 5 MB file on the busy server **[measured]**. Now the box shows a small piece of the text at the place of the reader (`src/UnreadRest.tsx`).

- **What is read:** `src/pieceAt.ts` cuts from about 4,000 characters above the line to 12,000 below it, 30,000 at most, and the page reads it with the same plugins and components as the first part. Finding the lines and code fences of 10 MB takes one pass, about 30 ms **[measured]**.
- **Where it is cut:** at a heading, else at another block, else at a list item. Deep in one long code block or table, the opening line of the fence or the two head lines of the table are put in front, so the text is still read as code or as a table.
- **Which line:** the remembered place (`ReadingPlace`), when the host put the page back at it and the reader has not moved since. It may still be on its way from the host's storage; the piece waits for it for 1 s at most (`PLACE_LOAD_MS`). Without one, the scroll position is taken as a share of the text.
- **When the reader scrolls** out of the piece, another one is made once the page is still for 80 ms, or after 250 ms of scrolling without a stop. Text already on the screen stays where it is.
- **It is held by a line, not by its place in the box.** The first part above it grows while its code is coloured, which moved the piece by about 120 px **[measured]**. So a line of the piece is kept at its height on the screen (`Anchor`).
- **It is a picture, not a part of the document** (`src/pieceMarks.ts`). It has no `data-line`, no `id` and no task line, so no link, `open FILE:LINE`, note, contents list or "is it in the first part" check can take it for the real text; its lines are kept as `data-fv-piece-line`. It is `inert`, find in page skips it, and its task boxes show the reader's marks and change nothing.
- **The swap:** when the read arrives, `SectionedBody` asks the piece which line is at the top of the screen (`beforeSwap`), draws the sections on the screen in the same step, and puts that line at the same height before the page is painted. It does not when a jump is waiting (a link, a line).
- **Known limits:** links inside the piece cannot be clicked and its text cannot be selected until the read is done. A link reference or footnote defined far away shows as plain text in the piece, as in the first part.

Tests: `src/pieceAt.test.ts` (where it is cut), `src/pieceMarks.test.ts` (no mark that a lookup could take), `apps/desktop/test/renderer/unreadPlace.test.ts` (reload, restart, scrolling while loading, long code block, table and list, no headings, Windows line ends, front matter; all of them fail without this).

## How to measure

The bench scripts are kept outside the repo. To repeat them:

- Build the desktop app and run it in Electron under xvfb, with a fresh home folder for each run.
- Open the file with the `filemark open` command.
- Record:
  - **first screen:** the time until the first heading shows;
  - **complete:** the time until `data-fv-read` is set;
  - **longest freeze:** the longest main-thread task, from a `PerformanceObserver` for `longtask`, or from a Chrome trace (`RunTask` events) when you need to see what is inside.
- For memory (`mem-desk.mjs`): force a garbage collection three times (`HeapProfiler.collectGarbage` over the DevTools protocol), then read `Performance.getMetrics` (JS heap, listeners) and the window process memory. To see what holds a document (`leak.mjs`), take a heap snapshot and walk back from the detached elements to a root.
- The made-up test files: `big-5mb.md` (mixed prose, tables, code, lists, a diagram), `tasks-5mb.md` (75,000 task lines) and `big-10mb.md`. These are too even: they hid the slow reads above. So the bench also uses files of other shapes: `heads.md` (1.9 MB, 100,000 short headings), `mixed.md` (5 MB, 21,782 headings, HTML blocks and details, right-to-left text and emoji, very long lines, footnotes and link references at the end), `table.md` (2 MB, one table of 22,400 rows) and `crlf.md` (Windows line ends, a long nested list and a long code block).
- **Places** (`places-desk.mjs`, `places-ext.mjs`): every way to open or come back to a place, each on a file not read yet and on one that is read (see "Coming back to a tab").
- **While loading** (`fresh-desk.mjs`): within a second of a first open of `mixed.md` or `heads.md`: `view scroll LINE`, `open FILE:LINE`, `note add` on a far line, `fold list` and `fold close` of the last section, the find count, `loading` and the sign, a change on disk, raw and back, and returns.
- **A place not read yet** (`reload-desk.mjs`, `scroll-desk.mjs`): a small script in the page notes in every frame which line is at the top of the screen and whether there is text in its middle, from the first moment. Reload the window (and start the app again) at part 20 and far down, and scroll, jump and drag while the file loads; on 1, 5 and 10 MB and on files that are one long code block, table or list.
- **Raw and rendered** (`raw-desk.mjs`): on mixed.md, big-5mb, mid-450k and small.md, rendered at a line → raw → rendered, then raw, scroll, rendered: the line at the top stays within 3 lines each time. `main` fails it (the raw view of mixed.md opened 16,000 lines away).
- **Memory of kept reads** (`mem-kept.mjs`): the JS heap after a forced garbage collection with 0, 1, 4 and 10 big tabs, then with a small file shown, then with every tab closed.

Compare only against a run of `main` made in the same period, on the same machine.

## Findings

Machine: a shared Linux server with 4 CPUs given to each run. Other jobs were running, so the load was 12 to 80 and timings vary by ±30 %. The desktop app is Electron 45 under xvfb. The extension and VS Code runs use the Playwright Chromium.

### Desktop, before → after **[measured]**

Final build, median of 3 fresh-app runs, 2026-12-28. "Before" is `main` measured on 2026-12-27; big-5mb was measured again in the same period as the final runs (1 run, 61.1 s, matching).

| File | First screen | Whole file read | Longest freeze | Window process memory |
|---|---|---|---|---|
| big-5mb (mixed) | 0.2 s → 0.15 s | 61 s → 9.1 s | 26.1 s → 0.92 s | 6,660 MB → 511 MB |
| tasks-5mb (75,000 tasks) | 0.3 s → 0.16 s | 82 s → 7.6 s | 73 s → 0.13 s | → 1,158 MB |
| big-10mb (mixed) | 0.2 s → 0.21 s | 84 s → 23.2 s | 79 s → 1.96 s | → 760 MB |

- **First screen:** the time until the first heading is on screen. `main` already drew its first screen early (big-5mb 164–224 ms, tasks-5mb 265–360 ms, big-10mb 178–194 ms) and then froze, so the gain is in the longest freeze and the time until the whole file is read, not in the first screen.
- **Longest freeze:** the longest main-thread task from the open until the whole file has been read.

The aim was a longest freeze under 0.2 s on 5 MB files:

- **tasks-5mb meets it.**
- **big-5mb and big-10mb do not.** Their longest freeze is the one layout when the read version is swapped in (next section). It grows with the size of the file: 0.92 s at 5 MB and 1.96 s at 10 MB. Every other task during the open is under 0.26 s.

Extension, tasks-5mb, Chrome trace: the longest task is the swap at about 290 ms. The first part's render is about 134 ms of ReactMarkdown plus 53 ms in the tasks panel's list measuring **[measured]**.

### Causes found and fixed

1. **Jumps that landed in the wrong place.**
   - A saved scroll place was restored when the read arrived. It overrode a jump the reader had made in the meantime.
   - Our own stick-to-end pulled a jump that started from the end back to the end.
   - Fix: a pending lookup newer than the reader's last move wins (`pendingAt` against `movedAt`), and our own end scroll is ignored (`ownTop`).
   - After the fix, jumps to the end, to a middle heading, to a `:LINE` and to a search hit each landed 20 of 20 times on all three big files. In 10 of each 20 runs the jump was made during the background read **[measured]**.
   - The cause was in our code, so other virtual-list libraries were not tested for this.
2. **A page that scrolls itself (VS Code).** When no box above the document scrolls, `scrollerOf` found nothing. Place keeping, stick to the end and the jump pause were all off. Now `document.scrollingElement` is used, with the window as the frame. After the fix, VS Code passed 12 of 12 feature checks **[measured]**.
3. **Export marked links one by one.** Marking broken `#links` searched the page for each link. For a sectioned page it now uses `sectionIds()`. Export of a 5 MB file went from more than 7 min to 59 s (`main` takes 76 s) **[measured]**.
4. **Tasks read twice, then sent in one message.** The viewer and the host's task list each read the tasks of the same file, and each answer arrived as one message of 75,000 tasks. That gave main-thread tasks of about 380 ms and 270 ms. Now one worker answers both, in parts of 2,000 (`TASKS_PER_MESSAGE`). After the fix, no task message shows in the long-task list **[measured]**.
5. **Heading ids and link extraction on the page (desktop).** `headingIds()` over the whole source took 218 ms, and the link index took 103 ms, in the same early task. The desktop now takes the ids from the sections, and both apps index links after a timer for big files. The early task went from about 650 ms to 0.19–0.31 s **[measured]**.
6. **Worker blocked by a page's rules.** In a page whose rules forbid workers, the read failed. The client now waits for the worker's ready message and otherwise reads on the page (`READY_MS`) **[measured]** in the VS Code harness.

### Files with many headings or HTML **[measured]**

A first tester's files of other shapes took about 50 s to read: `mixed.md` (5 MB, 21,782 headings, HTML blocks) and `heads.md` (1.9 MB, 100,000 headings), against 7 s for big-5mb. Three causes, each growing with the square of the file:

1. **`indexOf` on the children of the root.** `unist-util-visit` and the find-and-replace of `remark-gfm` (web links) ask `parent.children.indexOf(node)` for each node they visit, which scans the root's children every time. With 100,000 top-level blocks that is billions of steps. Fix: `src/fastChildIndex.ts` gives every list of 256 or more children its own `indexOf`, backed by a map that is checked on each answer and made again when the list has changed. It is added twice in `pipeline.ts`: first of the remark plugins (also inside the Markdown read itself, where `remark-gfm` runs its find-and-replace), and again after `rehype-raw`, which makes the tree anew. The property is not enumerable, so the tree, its JSON and `structuredClone` are unchanged. Test: `src/fastChildIndex.test.ts` (the same tree as the plain plugins, and a right answer after the list changes).
2. **Line ends looked up from the start of the text.** With HTML in the file, `rehype-raw` reads the file's text with `vfile-location` for one position only, that of the whole document (the root, unused). `vfile-location` looks for `\r` from each line to the end of the text: on a file with `\n` line ends that is the whole rest of the text, for every line. `rehypeRawWhenNeeded.ts` gives `rehype-raw` a copy of the file whose text is empty; the tree that comes out, positions included, is the same as before (`src/fastChildIndex.test.ts` compares it with the plain plugins on a long file with HTML blocks).
3. **Our own measuring of a drawn section** (see "Drawing, measuring and keeping sections"): a Range over a section of about 1,900 headings took 36.7 s in one call. Now the first and last block are measured.

Worker read times in Node on the server, before → after: heads.md 83 s → 12–13 s, mixed.md 60 s → 13.7 s, big-5mb 17.5 s → 13.3 s, table.md 12.8 s → 9.5 s.

In the desktop app, first open, time until the whole file is in the page, median of 3 runs (range), the released `main` and this build one after the other on the busy server. On `main` the window is frozen for most of that time; here it answers throughout.

| File | `main` | This build |
|---|---|---|
| big-5mb | 13.4 s (11.4–35.0) | 9.5 s (8.8–12.3) |
| big-10mb | 95.3 s (1 run) | 22.5 s (1 run) |
| heads.md | 48.8 s (43.3–61.8) | 11.0 s (11.0–11.4) |
| mixed.md | 64.4 s (13.0–67.2) | 9.2 s (6.7–13.7) |
| table.md | 12.4 / 13.0 / 11.1 s (three more runs) | 13.4 / 13.9 / 16.5 s (three more runs) |
| crlf.md | 10.1 s (1 run) | 1.0 s (1 run) |

**table.md is slower here: accepted.** In three alternating pairs it took 1.0 s longer by the median and 2.4 s by the mean. The whole file is one table, so it is one section and cannot be drawn in parts. The read runs in the worker (the window answers meanwhile), then the read tree is unpacked on the main thread (1.1 s) and the table is laid out once (2.8 s, the same work `main` does). The extra time is the unpacking. Longest freeze of the window on that file: `main` 11.3 s (the whole load), this build 8.2 s (unpacking, drawing and laying out the table at the end), one profiled run each.

### Tried and dropped

- **First part only, with a "Draw all" button.** It was removed because, by design, links, `:LINE`, notes and tasks near the end could not work.
- **`content-visibility: auto` on contents-list rows.** One layout took 44 s **[measured]**. Reverted.
- **The browser's own scroll anchoring** instead of `keepPlace`. The desktop turns it off (`overflow-anchor: none` in `reading.css`), and it cannot tell a reader's place from a jump in flight **[source]**.

### The longest freeze left: the swap on the desktop

When the background read arrives in Filemark Desktop, one task of about 1.0 to 1.3 s remains on big-5mb **[measured]**.

- **Where:** the browser lays out the page once, forced by `getBoundingClientRect` in the `SectionedBody` layout effect, which measures section 0. The desktop's place keeping (`reading/place.ts`) does the same in its mutation callback.
- **What the trace shows:**
  - The layout itself takes almost all of the time (`LocalFrameView::performLayout`).
  - Only 11 of about 4,500 layout objects are marked dirty.
  - Text shaping takes 1 ms.
- **Ruled out, each by a run of the same trace with one CSS rule added before the open [measured]:**

  | Change | Task |
  |---|---|
  | none | 0.99 s |
  | text of the boxes not drawn yet set to `display: none` | 0.99 s |
  | contents list set to `display: none` | 0.94 s |
  | every box 20 px high | 1.05 s |
  | all three at once | 0.99 s |

- **Also ruled out:**
  - A forced layout of the same page after the swap takes 10 ms.
  - The body laid out from nothing takes 42 to 57 ms, and the contents list 108 to 182 ms.
  - 173 new boxes with 30,000 characters of hidden text each take 4 ms.
  - The page before the swap lays out in 2 ms.
  - Container queries: the desktop sets no `fv-doc` container, so there are none to query.
  - The browser's scroll anchoring is off in the desktop (`overflow-anchor: none`).
- **Contents list in parts:** with the whole contents list added in one go, this task took 1.85 s; adding it 300 rows per frame (`TOC_PART` in `MDXViewer.tsx`) brought it to 1.0 to 1.3 s **[measured]**, two runs each. So the parts are kept.
- **Not found:** what makes this one layout slow. The cost appears only in the first layout after the swap. Moving the measuring to a later frame would only move the same layout there **[judgement]**.
- **Extension and VS Code:** in the extension, the same swap on tasks-5mb took about 290 ms. Of that, restyling 3,664 elements took about 177 ms: section 0 gains 1,350 task chips **[measured]**.

### Files under the limit **[measured]**

Desktop, final build against a fresh `main` build, run back to back, median of 3 fresh-app runs each:

| File | Same HTML as `main` | First screen `main` → new | Complete `main` → new | Longest freeze `main` → new |
|---|---|---|---|---|
| small.md (21 KB) | yes | 199 → 189 ms | 704 → 652 ms | 145 → 143 ms |
| mid-450k.md (just under the limit) | yes | 170 → 203 ms | 5.08 → 5.66 s | 1.52 → 1.60 s |

These differences are within the server's run-to-run noise (±30 %): an earlier pair of runs gave the new build the lower number on mid-450k (3.71 s against 4.34 s). Files under the limit take the old drawing path, the same as `main`.

The drawn HTML of five files was saved from both builds and compared byte for byte: the two above, plus `examples/tasks-full.md`, `examples/emoji-cheatsheet.md` and the website's `datagrid-full.md`. All five are the same. The only parts that differ from run to run are the random diagram ids (`fv-mermaid-<n>-<random>`) and the temporary folder name, which are the same in both after they are replaced with a fixed text.

### Memory of kept reads **[measured]**

JS heap after a forced garbage collection (`mem-kept.mjs`), copies of big-5mb, desktop:

| Tabs | No kept reads | Kept reads (final limits) |
|---|---|---|
| 1 | 120 MB | 120 MB |
| 4 | 138 MB | 320 MB |
| 10 | 174 MB | 356 MB |
| 10, a small file shown | 79 MB | 351 MB |
| every tab closed | 79 MB | 79 MB |

One kept read of a 5 MB file holds about 60 MB, so the kept reads cost at most about 180 MB. With 4 reads and no character limit it was 447 MB with 10 tabs, and the reads stayed after every tab was closed; hence the character limit and the drop on close.

### Memory with many tabs **[measured]**

Desktop, renderer process, after three forced garbage collections. Ten copies of big-5mb and ten copies of small.md, each with its own title.

Final build, 2026-12-28. "Listeners before" is the same run on the build before the fixes below.

| State | JS heap | Elements on the page | Listeners | Listeners before | Window process |
|---|---|---|---|---|---|
| Start, nothing open | 8 MB | 548 | 286 | | 142 MB |
| 1 small file | 14 MB | 2,543 | 504 | | 224 MB |
| 10 small tabs, each visited once | 20 MB | 2,775 | 540 | | 249 MB |
| Small tabs closed | 19 MB | 694 | 312 | 494 | 234 MB |
| 1 big file (5 MB) | 116 MB | 17,591 | 7,509 | 7,509 | 1,114 MB |
| 10 big tabs, each visited once | 167 MB | 17,707 | 7,528 | 7,528 | 451 MB |
| All big tabs closed | 71 MB | 694 | 312 | 7,468 | 287 MB |
| 2 big tabs open (one shown) | 172 MB | 17,603 | 7,511 | 15,067 | 455 MB |
| After 20 switches between the 2 | 172 MB | 17,603 | 7,511 | 15,067 | 1,181 MB |

- **Switching does not grow memory:** the heap, the elements and the listeners are the same after 20 switches as before them.
- **With no tab left at all** (`leak.mjs`, two big copies opened and closed): 24 MB of heap and 265 listeners after the fixes; 11,941 elements and 2,578 listeners were held before.
- **Two big tabs open, the first moved to its middle by a jump** (`leak.mjs`, a heap snapshot): 26,698 nodes in all, counting those not on the page, and 7,464 listeners, from 61,784 and 15,020 before. The snapshot finds nothing of the hidden document left.

- **Only the document on screen is drawn.** Ten big tabs cost about the same as one: the page has about 17,600 elements and 7,500 listeners with one big tab or with ten.
- **Window process memory** (the operating system's count) is given back slowly and varies by hundreds of MB from run to run. The JS heap, the element count and the listener count are the numbers to compare.
- **What is left after every big tab is closed** is the project's task and link indexes of the ten files, which stay while the files are in the project, and one diagram's SVG held by the diagram library's own cache.

Three faults held on to closed or hidden documents. All three are fixed:

1. **The reading place of a box with no document.** `reading/place.ts` (desktop) remembered the block at the top of each box. When the last tab closed, the box stayed with no document, and the remembered block kept the whole closed document: 11,941 elements and 2,578 listeners. Now a box that shows no document forgets its place. Test: `apps/desktop/test/renderer/placeRelease.test.ts`, which fails without the fix.
2. **The last jump's target.** `apps/chrome-ext/src/app/sourceTarget.ts` (used by the desktop too) follows a jump's target while the page grows. When the following ended, it put back a new empty function made inside `follow`. That function kept `follow`'s scope, so the target, and through it the whole document, stayed in memory after its tab was left or closed. With two big tabs, the listeners were 15,067 instead of about 7,500. Now it puts back one empty function made at the top of the module. Test: `apps/chrome-ext/src/app/sourceTargetRelease.test.ts`, which forces a garbage collection and fails without the fix.
3. **The last text's hash.** `apps/chrome-ext/src/app/textHash.ts` remembers the last text it hashed, so asking twice costs nothing. It kept one 5 MB text for as long as the window was open. Now it forgets it after 10 s. This one is checked only in the bench (a heap snapshot): a kept string cannot be seen from a unit test.

### Coming back to a tab **[measured]**

The desktop keeps each tab's place as a scroll position, and the body keeps it as a block too (above).

- **First fault:** the boxes not drawn yet got their heights from a new guess on each return, so the same scroll position pointed at a different line: in 10 returns the place moved up by about 1,000 lines each time. Fix: `SectionedBody` remembers the measured height of each drawn section, per document text and width (`geometries`, the last 20 documents).
- **Second fault:** after a jump into a part not drawn yet (`open ret.md:64000`), the block at the top of the screen was still a box, so no place was noted, and each return landed lower (a later run: 65,389 and then on). Fix: the place is noted again until a drawn block is at the top (`PLACE_NOTE_TRIES`).
- **Why the earlier bench passed both:** it opened the file, waited for the read, and only then jumped and left; and it came back with the same small file in between. The bench now opens at a line as the first open of the file, comes back after a jump, with a different big file in between, 10 times, and also after four other big files (the kept read is gone), after a window reload and after a restart with the tab open. The build before these fixes fails it; the new one passes all 35 cases (`places-desk.mjs`).
- **Third fault, in files under 500,000 characters:** these had only the scroll position. A 390 KB file left 300 ms after a jump to a heading was 225,316 px high; when it came back, with the colours of its 521 code blocks already known, it was 251,876 px high, and the same position showed line 5300 instead of 5750 (11,776 px away). In the desktop, opened at a line and left just after the jump landed: 34,880 px away. A diagram drawn late above the reader moved it by 336 px. Fix: the place by line for these files too, noted as the document goes and held for 1.5 s after it is put back. After it the same line is back within 1 px, at 21 KB, 390 KB, 1, 5 and 10 MB, after a jump and after scrolling. Tests: `apps/desktop/test/renderer/returnPlace.test.ts`.
- **Kept reads** (above): a return to one of the last few documents is drawn at once at its place (about 1 s from the command to the answer, the right line at once); one that is no longer kept is read again (about 10–13 s for 5 MB on the busy server) with the loading sign, and then put at the same line.

### A place not read yet **[measured]**

The same machine and hour, `main` and the change side by side, on a busy server. Time from the reload until there is text at the reader's place:

| Desktop, case | before | after | longest freeze, before → after |
|---|---:|---:|---:|
| 1 MB, part 20, window reload | 4.2 s | 1.0 s | 265 → 244 ms |
| 1 MB, far down, window reload | 4.5 s | 0.7 s | 307 → 284 ms |
| 5 MB, part 20, window reload | 15.3 s | 1.1 s | 275 → 268 ms |
| 5 MB, part 20, app started again | 16.0 s | 1.3 s | 366 → 284 ms |
| 5 MB, far down, window reload | 16.0 s | 1.0 s | 314 → 282 ms |
| 5 MB, far down, app started again | 15.4 s | 1.3 s | 369 → 514 ms |
| 10 MB, far down, window reload | 21.5 s | 0.8 s | 255 → 212 ms |

- About 0.3–0.6 s of the time after is the window itself starting: the page is not there yet.
- **The packed app on a laptop** (Apple silicon): text after 0.2–0.5 s in the same cases; the read is done after 1.3 s (1 MB), 5.1 s (5 MB) and 10 s (10 MB), and until then the page was blank before. No freeze over 131 ms.
- **The extension** (5 MB, a jump to 40 % while it loads): blank for 7.6–9.3 s before, 0.2–0.3 s after.
- **Scrolling before the read is done** (5 MB, first open; a steady wheel, jumps to 20 %, 40 % and the end): blank for 12–14 s before, 0.05–0.4 s in all after.
- **At the swap** the line at the top of the screen moves by 0.5 px at most in these cases, and by 1.1 px in one long code block. At the very top of a long list it moved by 3 px.
- **One long table** (9,000 rows, 0.8 MB) freezes for about 1 s when the read table is drawn, with and without this change (0.93 s on `main`): it is one section.

## Why this method

### Sections, not one block per Markdown block

- **Options:** one virtual row per top-level block, or sections of many blocks.
- **Choice:** sections of about 30,000 characters.
- **Why:** a 5 MB file has more than 100,000 top-level blocks. One row each would mean that many measured heights and that many React roots. With 173 sections, the list of boxes stays small and each draw is one React update.
- **Evidence:** a section draws in one frame; the first part (about 25,000 characters) takes about 134 ms in ReactMarkdown in the extension **[measured]**.
- **Cost:** a section is drawn whole even when only a few lines show.
- **Would change our mind:** sections that take more than one frame to draw on a slow machine.

### Where to split, and the size

- **Options:**
  - split the text at blank lines, as the article does, at about 140 KB;
  - split the read tree at top-level blocks.
- **Choice:** split the read tree, about 30,000 characters, lists split between items.
- **Why:**
  - Splitting the text breaks lists, tables, references and footnotes; the article accepts that **[source]**. Ours must not.
  - 30,000 characters is the first part's size, so the first screen and every later draw cost about the same **[judgement]**.
- **Evidence:** the same-HTML proof in `readSections.test.ts` **[measured]**.
- **Cost:**
  - The whole file is read before anything past the first part can show: about 10 to 13 s for 5 MB on the busy server.
  - Jumps made before then wait (pending lookup).
- **Would change our mind:** a reader that streams a valid tree in order.

### Worker, not the main thread

- **Options:** read on the page in idle slices, or read in a worker.
- **Choice:** a worker, with reading on the page only as a fallback.
- **Why:** the reader is one long synchronous call (about 2 s per MB), and slicing it would mean changing the parser.
- **Evidence:** on big-5mb the longest freeze went from 26 s to 0.92 s, and the whole file is read in 9.1 s instead of 61 s **[measured]**.
- **Cost:**
  - Sending the tree back costs about 2.4 ms per section on the page **[measured]**.
  - The worker is a separate built file (tsup).
- **Would change our mind:** a host that cannot start workers at all. The fallback covers it, more slowly.

### Our own code, not TanStack Virtual, virtua or react-virtuoso

- **Options:** a virtual-list library, or about 700 lines of our own.
- **Choice:** our own code.
- **Why:**
  - These libraries remove rows that leave the view. Find in page, print, copy and the anchors that hosts look up need the DOM to stay.
  - They also own the scroll element, while our hosts already own theirs (the desktop pane, the extension shell, the VS Code page).
- **Evidence:** the jump bugs were in our code and were fixed there. The libraries were not tested for them **[judgement]**.
- **Cost:** we keep the place-keeping code ourselves.
- **Would change our mind:** memory that grows too large with drawn sections; see the memory findings.

### Keep drawn sections

- **Options:** remove sections far from the view, or keep them.
- **Choice:** keep them.
- **Why:**
  - Removing them breaks text selection that spans them, the browser's find, and element references held by notes and hosts.
  - It also moves the page again when the reader scrolls back.
- **Cost:** memory grows as the reader scrolls through the whole file.
- **Would change our mind:** see the memory findings.

### The size limit, 500,000 characters

- **Options:** a smaller limit (the article uses 2 MB **[source]**), or always on.
- **Choice:** 500,000 characters.
- **Why:**
  - Below it, the old path draws the whole file in a few seconds at most.
  - Keeping small files on the old path means same HTML, same speed and no risk.
  - The lazy-block path from 200,000 characters still helps between 200,000 and 500,000.
- **Evidence:** small files give the same HTML and the same speed as `main` (Findings, "Files under the limit") **[measured]**.
- **Would change our mind:** files between 200 KB and 500 KB that still freeze.

### One read for links, footnotes and ids

- **Options:**
  - read each section on its own and fix references and ids up across sections;
  - read the whole file once and split the tree.
- **Choice:** read once, then split.
- **Why:** ids, references and footnotes come out as the whole document's by construction. Nothing has to be fixed up.
- **Cost:** no section can show before the whole read is done (see above).

### No "draw all" button

- **Why:** everything that needs the whole document asks for it (`drawTo({ all })`, print, copy, export). A button would be a workaround for a missing lookup **[judgement]**.

### What we took from the article

Source: [How I render 10 MB Markdown files in the browser](https://igorstechnoclub.com/how-i-render-10mb-markdown-files-in-the-browser/) **[source]**.

| From the article | What we did |
|---|---|
| Sections of 140 KB, split at blank lines, outside code fences | 30,000 characters, split at blocks of the read tree, lists between items |
| Height estimated from line count, corrected after drawing | Estimated from characters, corrected from drawn sections |
| Scroll correction when a section above changes | `keepPlace` on the first drawn block on screen |
| Heading → section index for contents and links | Ids per section in the plan, `drawTo({ id })` |
| Its own search over the source text, which draws the section of a hit | The desktop's find counts every section's text (`FIND_ROWS_EVENT`); browsers find the `hidden="until-found"` text |
| ResizeObserver for late pictures | Stick to the end when the body grows; the desktop keeps the place on resize |
| Removes sections that leave the view; caches their HTML | Kept drawn (see above) |
| Accepts broken lists, tables and references at a split | Not accepted: the tree is split, not the text |
| No worker | Worker read |

## Known limits

- Before the background read is done (about 10–13 s for 5 MB on the busy server):
  - only the first part is in the page, and a picture of the text at the reader's place;
  - lookups wait and are done when it arrives;
  - print, copy and export wait;
  - the browser's own find sees only the first part.
- When `print` is opened from the browser menu before the read is done, it prints the first part only.
- Review (desktop) lists a 5 MB file as too large, the same as `main`.
- Coming back to a big tab that is no longer among the kept reads reads it again in the worker (about 10 s for 5 MB on the busy server); until then the first part, a piece of the text at the reader's place and the loading sign show.
- A file opened in a tab that is not shown is read only when it is shown (desktop and extension: only the shown document is drawn).
- The heights remembered for coming back are kept for the last 20 documents. An older one starts from the guess again; the place by block still puts the same line back.

## If you change X, also check Y

- **`SECTION_CHARS` or `splitList`:** run `readSections.test.ts`, and check that find rows still match the drawn text (`findText` follows `pageText.ts`).
- **The plugins in `pipeline.ts`:** both the first part and the worker use them. A plugin that needs the whole document (references, footnotes, ids) only works in the worker read, so check the first part too.
- **`placeOf` / `keepPlace` / `stickToEnd`:** run the 20-of-20 jump checks, and check live reload while scrolled to the middle.
- **The plugins, the first part, or a mark that lookups read (`data-line`, `id`, a task line):** check the piece too (`pieceMarks.ts`): it must not have the mark.
- **`readingPlace.ts` or what a host saves as the scroll position:** the place is put back only at the very position the host saved. Run `returnPlace.test.ts`, and leave a file right after a jump, before its code is coloured.
- **`scrollerOf`:** check a page that scrolls itself (VS Code) as well as a scroll box (desktop, extension).
- **A new feature that looks for an element:** call `drawTo` before the lookup, or `whenRead` and look again.
- **A new check that runs over every link:** use `sectionIds()`, not `drawTo`.
- **The worker protocol (`readProtocol.ts`):** check the fallback with workers blocked.
- **`SECTIONS_FROM_CHARS`:** check `TASKS_OFF_PAGE_FROM_CHARS`, which must stay equal.
- **Anything kept at module level that can reach an element** (the last jump, a cache keyed by an element, a function made inside a function that saw one): on a big document one element keeps the whole document. Run `mem-desk.mjs` and `leak.mjs` (open, leave and close big tabs) and check that the listener count goes back down.
- **How box heights are guessed or remembered (`boxPx`, `geometries`):** check the `BACK` lines of `mem-desk.mjs`: a return must land on the same line every time.
- **The plugins, or a new one that walks the tree:** keep `remarkFastChildIndex` first and `rehypeFastChildIndex` after `rehype-raw`, and time `heads.md` and `mixed.md` in the worker: a walk that asks a parent for a child's place is slow on a root with 100,000 children otherwise.
- **How the raw view cuts, draws or colours its text (`rawParts.ts`, `RawParts.tsx`, `rawColours.ts`):** run `rawParts.test.ts`, then check on a 5 MB file: find in page far away, select and copy across parts, a jump to a line and from the Tasks panel, wrapping with a very long line, a theme change, live reload, and raw → rendered → raw. Code that looks for `.line` elements must also know the parts (`rawPartsIn`).
- **`READS_KEPT`, `READ_CHARS_KEPT`, or what a read holds:** run `mem-kept.mjs`: the heap with 10 big tabs, and back down once every tab is closed.
- **The tabs of a host:** call `openFilesChanged` with the ids of every file open in a tab, or closed tabs keep their reads until four newer ones push them out.

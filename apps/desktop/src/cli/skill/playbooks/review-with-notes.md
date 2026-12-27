# Playbook: review with the user's notes

**Intent:** "read my notes on the plan and answer them", "what did I comment on PLAN.md", "what changed in the spec since my last read", "compare the revisions".

Notes are comments the user leaves on lines of the file the project's window shows. They live only in that window: they are gone when it closes or shows another file. So never open another file in that window while the user reviews, and never close it.

## Read and answer the notes

1. **See which file the window shows.**

   ```bash
   filemark view show --project Site --json
   ```

   `data.path` is the file with the notes. If it fails with `not_open`, the window is closed and there are no notes to read: tell the user.

2. **Read the notes.**

   ```bash
   filemark note list docs/PLAN.md --json
   ```

   Each note has `number`, `line` and `lineEnd` (numbers, or null), `heading` (the section it is in), `quote` (the text it is about) and `text` (what the user wrote). If the window shows another file, the command fails and says so; don't switch files to read them.

3. **Act on them.** A note is the user's comment to you, not a command for Filemark. Change the document yourself, on disk or with `filemark file write FILE`; the window shows the new text on its own.

4. **Answer in the chat**, one short line per note, by its number and line. When the user wants the answer next to the text, add a note of your own:

   ```bash
   filemark note add docs/PLAN.md --line 42 "Done: the build order now starts with the parser."
   ```

   The note goes on the paragraph, list item or table row that holds line 42, and shows that block's first line.

5. **Keep or clear them only when asked.** `note export` prints them as text to keep; `note remove` and `note clear` delete at once, without asking.

   ```bash
   filemark note export docs/PLAN.md
   filemark note remove docs/PLAN.md 2
   filemark note clear docs/PLAN.md
   ```

## Compare revisions

A revision is a copy of a file's text that Filemark saved. These commands work with the window closed.

1. **Turn revisions on before you change the file.** It saves a revision of the file as it is now, and while the window shows the file it saves one each time the file changes. `revision save` saves another at any time; the last 5 are kept.

   ```bash
   filemark revision on docs/PLAN.md
   ```

2. **After the change, see what changed.** With no ids, `diff` shows the newest change, as the window's history panel does: the newest revision against the file now when they differ, else the last two revisions. While the window shows the file it saves a revision on each change, so you usually get the last two revisions (1 against 2). To be sure, name them: a number from `revision list`, or `current` for the file now.

   ```bash
   filemark revision list docs/PLAN.md --json
   filemark revision diff docs/PLAN.md
   filemark revision diff docs/PLAN.md 1 current
   ```

   `revision diff` prints a unified diff; with no ids it fails only when there is one revision and the file still matches it. Tell the user what changed in plain words, not the whole diff.

3. **To show an old revision in the window** (it must show the file), and to go back:

   ```bash
   filemark revision view docs/PLAN.md 1
   filemark revision restore-view docs/PLAN.md
   ```

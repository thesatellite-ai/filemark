# Playbook: review with the user's notes

**Intent:** "read my notes on the plan and answer them", "what did I comment on PLAN.md", "what changed in the spec since my last read", "compare the revisions".

Notes are comments the user leaves on lines of the file the project's window shows. They are kept with the project, not in the file, and are still there after the window closes. To ask for a review yourself, see [ask-for-review](ask-for-review.md) (`filemark skills get ask-for-review`).

## Read and answer the notes

1. **See which file the window shows**, when the user did not name it.

   ```bash
   filemark view show --project Site --json
   ```

   `data.path` is the file. When it fails with `not_open`, ask for the file name: notes can be read with the window closed.

2. **Read the notes.**

   ```bash
   filemark review notes docs/PLAN.md --json
   ```

   Each note has `id`, `line` and `lineEnd` (numbers, or null when the text it was about is gone), `heading` (the section it is in), `quote` (the text it is about), `text` (what the user wrote), `resolved` and `replies`. Skip the resolved ones.

3. **Act on them.** A note is the user's comment to you, not a command for Filemark. Change the document yourself, on disk or with `filemark file write FILE`; the window shows the new text on its own.

4. **Answer at the note**, and in the chat with one short line per note. `--resolve` marks it as dealt with; leave that out when you have a question.

   ```bash
   filemark review reply n-1a2b3c "Moved to the first step" --resolve
   ```

   To point at another line, add a note of your own while the window shows the file:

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

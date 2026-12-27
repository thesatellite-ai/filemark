# Playbook: ask for a review and go on working

**Intent:** "let me review the plan", "ask me before you finish the spec", "did I comment on it yet", "which of your edits did I reject", "is the document fine".

Nothing here blocks you. A review request returns at once, your edits are on disk at once, and the user looks when they want. Only `review wait` waits, and only when you call it.

## Ask

1. **Check the document first**, so the user does not have to report broken parts. It exits with 1 when it finds something; fix that and run it again.

   ```bash
   filemark check docs/PLAN.md --json
   ```

2. **Ask, with one clear question.** Several files of one project go in one request.

   ```bash
   filemark review request docs/PLAN.md docs/RISKS.md --message "Is the order right? Is a risk missing?" --json
   ```

   Keep `data.id`. The files show up in the user's Needs you list, and no window comes forward. Tell the user in the chat that it is there.

3. **Go on working**, also on the same files. Notes stay at the text they are about when lines move.

## Read the answer

```bash
filemark review status r-4c1f0a --json
```

Works any time, also with Filemark closed. `state` is `open`, `done` or `canceled`; `answer` is what the user wrote to the whole review; `notes` holds each note with `id`, `path`, `heading`, `line`, `quote`, `text`, `resolved` and `replies`. Notes are there before the user presses Done, so you can start early, but the list can still grow.

When you truly can't go on without the answer, wait with a limit. It exits with 1 when the time is up, prints the notes so far and leaves the review open:

```bash
filemark review wait r-4c1f0a --timeout 300 --json
```

Lost the id? `filemark review list --json` shows the open reviews, `--all` the finished ones too.

## Answer the notes

1. Change the document for each note, then answer at the note. The user sees it below the note.

   ```bash
   filemark review reply n-1a2b3c "Moved to the first step" --resolve
   filemark review reply n-4d5e6f "Which owner do you mean?"
   ```

2. A review that is not needed any more: `filemark review cancel r-4c1f0a`. The notes stay.

3. Only when the user says in the chat that they are finished, press Done for them: `filemark review done r-4c1f0a`.

## See what the user kept and put back

The user sees each piece you changed since they last looked and can accept it (it is marked as seen) or reject it (the old lines are put back in the file). They may do it much later, or never: don't wait for it.

1. **Before you edit a file again, or when you come back to a job, look at what was rejected.**

   ```bash
   filemark changes list --rejected --json
   ```

   Each entry has `path`, `at` and `pieces`, with `before` (the text that is back in the file) and `after` (yours, which was taken out). Don't write the same text again: ask why, or find another way.

2. **Always read the file again before you edit it.** A reject changes it on disk.

3. **What still waits for the user:**

   ```bash
   filemark changes list --json
   filemark changes show docs/PLAN.md --json
   ```

4. **Accept or reject only when the user tells you to**, or to take back a piece of your own. A reject never overwrites newer text: when the same place changed again, that piece fails and the answer says so.

   ```bash
   filemark changes accept docs/PLAN.md
   filemark changes reject docs/PLAN.md --piece ID
   filemark changes undo
   ```

## What waits for the user

`filemark needs list --json` is the Needs you list: open reviews and files changed since they were last read, over all projects, newest first. `filemark needs clear docs/PLAN.md` (or the short id that `filemark needs list` prints first, such as `c-3f9a01bc`) takes a line out; do that only for your own test files, since the list is the user's.

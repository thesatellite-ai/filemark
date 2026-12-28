# Work with agents

Let an agent write while you read. It can ask you to review a file and gets your notes back. Its edits never wait for you, and you can put any piece back.

## Give an agent the command

An agent can do all of this with the `filemark` command. It carries short guides made for agents:

```bash
filemark skills list
filemark skills get core
```

Tell your agent to read `filemark skills get core` first. The same guides are in the app as a skill folder, `Filemark.app/Contents/Resources/skills/filemark-desktop`, which you can link into your agent's skills folder.

## Ask for a review

The agent asks, and goes on working:

```bash
filemark review request docs/plan.md --message "Is the order right?"
```

You:

1. Open the file from **Needs you**, the tray at the top right. The number on it is how many things wait.
2. Read the message above the document. Select text to add notes.
3. Press **Done**. You can type a short answer next to it.

The agent reads your notes at any time, with their heading, line and the text they are about. It can answer a note and mark it resolved:

```bash
filemark review list
filemark review status r-4c1f0a --json
filemark review notes docs/plan.md --json
filemark review reply n-1a2b3c "Moved to the first step" --resolve
filemark review resolve n-1a2b3c
filemark review wait r-4c1f0a --timeout 60
filemark review done r-4c1f0a --message "Good to go"
filemark review cancel r-4c1f0a
```

`r-4c1f0a` and `n-1a2b3c` stand for the ids the commands print. Nobody has to use `review wait`: it only holds up the command that runs it.

## See what changed

When a program edits a file, the edit is on disk at once. Filemark keeps the text from before and shows a bar above the document. Files made or changed with the `file` commands are your own changes and are not listed, except while a review is open in the project: then an agent's `file write` shows here too.

1. Click **Show** in the bar.
2. At each change, **Accept** marks it as seen. **Reject** puts the old lines back.
3. **Undo** takes back your last choice.

You never have to do this. Changes just add up until you look.

```bash
filemark changes list
filemark changes show docs/plan.md
filemark changes accept docs/plan.md
filemark changes reject docs/plan.md --piece 3f9a01bc
filemark changes undo
filemark changes list --rejected --json
```

`changes undo` says which file and which change it took back. The last one tells an agent which of its edits you put back.

## Needs you

One list for all projects: reviews, and files changed since you read them, newest first. Click a line to open the file at the right place. No window ever comes to the front by itself.

```bash
filemark needs list
filemark needs clear docs/plan.md
filemark needs clear --all
```

`needs list` starts each line with a short id, and `needs clear` takes that too. Clearing only shortens the list. A review stays open and a change can still be rejected.

## Good to know

- What you save in Filemark yourself is not listed as a change.
- Reject never writes over newer text. If the lines around a change are different now, nothing is written and it says so.
- More than 50 files changed at once, as after switching a branch, are one line in Needs you.
- Old text is kept for 30 days at most. Changes to files over 1 MB and to binary files are listed, but Filemark keeps no old text of them, so they can't be shown in pieces or rejected; accept marks them as seen. Working out the pieces of a larger file would make every window wait.
- All of it stays on your Mac, in Filemark's own folder.

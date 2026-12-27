# Playbook: change settings

**Intent:** "use dark mode", "make the text bigger in this project", "change the key for the sidebar", "turn off CSV files", "my settings file has a mistake".

Every setting is kept in one text file, `settings.jsonc`, in Filemark's data folder. It is JSON with `//` comments, as VS Code keeps its settings, and holds only the values that differ from the default. A saved change applies at once in every open window.

## The order: schema, edit, check

1. Read the schema first: `filemark settings schema` (or `settings.schema.json` next to the file). It names every setting, what it means, its allowed values, range, default and, for keys, examples. It works also when Filemark is not running.
2. Edit `settings.jsonc`, or change one value with the `settings set` command below.
3. Run `filemark settings check` and fix what it lists.

The file starts with `"$schema": "./settings.schema.json"`, so VS Code, Cursor and Filemark's own editor complete names and values and mark mistakes while you type. Filemark rewrites the schema when its version changes.

## Find the file and every name

```bash
filemark settings path
filemark settings list --json
filemark settings schema
```

`settings path` prints the file. `settings list` gives every setting with its name, value, default and what it allows. `settings schema` (the same as `settings.schema.json` next to the file) is the JSON schema: each name with its meaning, allowed values, range and default.

## Change a value

Either use the command, which checks the value first:

```bash
filemark settings set theme.mode dark
filemark settings set shortcuts.toggle-sidebar cmd+b
filemark settings reset json.indent
```

Or edit the file. Names are the dotted names of `settings list`, one per line; keys are written as people read them:

```jsonc
// Only values that differ from the default.
{
  "$schema": "./settings.schema.json",
  "theme.mode": "dark",
  "json.indent": 4,
  "formats.csv": false,
  "shortcuts.toggle-sidebar": "Cmd+B",
  "shortcuts.toggle-raw": "off"
}
```

On and off settings are `true` or `false`, numbers are numbers, and keys are like `"Cmd+Shift+F"`, `"Option+Cmd+J"`, `"]"` or `"off"`. A value back at its default can be taken out of the file. Comments, the order of the lines and names Filemark does not know all stay as you wrote them, also when the app or `settings set` changes the file. The file can be a link to one in a dotfiles folder: it stays a link.

## Check it

Always check after editing the file by hand:

```bash
filemark settings check
filemark settings check --json
```

It exits 0 when all is well. Otherwise it exits 1 and lists each problem with its line, column and reason (with `--json`, in `error.message`). The same problems as data, each `{line, column, name, reason}` in `errors` and `warnings`: `filemark status --json`, under `settings`.

- A file that is not valid JSON with comments (a missing comma, a missing quote) is not used at all: the last good settings stay in use, and the app and `settings set` do not write to the file until it is fixed. `ok` is `false`.
- A wrong value (a choice misspelled, a number out of range) is left out on its own; that setting keeps its last good value.
- A name Filemark does not know stays in the file and is reported, with the names near it.

`filemark status` and the window (a message at the bottom, and a line on the Settings page) show the same problems.

## Values one project keeps for itself

`theme.text-size`, `theme.width` and `theme.github-width` can differ per project. They are not in `settings.jsonc`; change them with `--project`:

```bash
filemark settings set theme.text-size 18 --project Site
filemark settings list --project Site --json
filemark settings reset --project Site
```

`own: true` in the list marks a value the project keeps for itself. `settings reset --project` makes the project follow the shared value again.

## After an update from 0.1.1

The first start of a newer version writes `settings.jsonc` from the settings 0.1.1 kept, once, and keeps a copy of the old data as `storage/global.0.1.1.json`. 0.1.1 itself keeps reading its old place: started again, it shows the settings as they were before the move, without later changes made in `settings.jsonc`. What is changed in 0.1.1 then comes into `settings.jsonc` at the next start of the newer version, unless `settings.jsonc` changed the same value too: then the file's value stays. Both cases are said in the window and under `notes` in `filemark status --json`; nothing changes silently.

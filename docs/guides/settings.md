# Settings and shortcuts

Change how Filemark looks and which keys it uses, in the app, in one file, or from the terminal.

## In the app

Press `⌘,`. For the look only, click the appearance button at the top right: light, dark and other themes, the font, and sizes.

One project can keep its own text size, width and zoom: choose **Keep text size, width and zoom for this project** in the command palette.

## In one file

Every setting is in `settings.jsonc`. It is JSON in which you can write comments.

1. Open Settings and click **Open settings file** under the title.
2. Change a value. The editor offers names and values while you type, and says what each one does.
3. Save. Every window follows at once.

```jsonc
{
  // Easier in the evening
  "theme.mode": "dark",
  "theme.text-size": 16,
  "editor.auto-save": "pause"
}
```

Only what differs from the default has to be in the file. A mistake never loses a setting: the last good value stays, and the line and the reason show.

```bash
filemark settings path
filemark settings check
filemark settings schema
filemark status
```

`settings check` lists every mistake; `status` says it too when there is one.

## From the terminal

```bash
filemark settings list
filemark settings get theme.mode
filemark settings set theme.mode dark
filemark settings set theme.text-size 18 --project Garden
filemark settings reset theme.mode
filemark window settings editor
```

`filemark settings reset` without a name puts every setting back.

`sidebar.close-deleted-tabs` (on at first) closes the tabs of a file deleted on disk, like `workbench.editor.closeOnFileDelete` in VS Code. Off: the tab stays and says the file is gone.

## Keys

`filemark shortcuts`, or Help › **Shortcuts**, lists every key. The ones with a setting can be changed:

1. Open Settings › **Shortcuts**.
2. Click a key and press the new one.

```bash
filemark shortcuts sidebar
filemark settings set shortcuts.toggle-sidebar cmd+shift+b
filemark settings set shortcuts.toggle-raw off
filemark settings reset shortcuts.toggle-sidebar
```

When the new key is already in use, Settings and the command say by what. Mac menu keys such as `⌘Q` can't be changed.

## Good to know

- Only the text size and width can differ between projects. All other settings are shared. A project's own value (`settings set NAME VALUE --project PROJECT`) is not in settings.jsonc: it is kept with the project in Filemark's data folder. `settings get` marks it "(this project's own)", and `settings reset NAME --project PROJECT` removes it.
- Filemark keeps settings, projects, tabs, notes and old versions in one folder. See it with `filemark app data-folder`.

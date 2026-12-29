# The filemark command

Do from the terminal, a script or an agent what you do in the window.

## Install it

With the downloaded app in your Applications folder, link its command once. (`task desktop:install`, which builds the app from source, does this for you.)

```bash
mkdir -p ~/.local/bin
ln -sfn /Applications/Filemark.app/Contents/Resources/bin/filemark ~/.local/bin/filemark
filemark status
```

If your shell does not find it, add `~/.local/bin` to your `PATH`.

## Learn it

```bash
filemark help
filemark help open
filemark guide list
filemark guide show command-line
filemark features search
filemark skills get cli
```

`filemark help` lists every command. With a name it shows options, output and examples of that one.

## Rules that hold for every command

- `--json` prints `{"ok":true,"data":…}` or `{"ok":false,"error":{"code":"…","message":"…"}}`.
- It ends with `0` when it worked, `1` when it failed and `2` when the command was typed wrong (error code `usage`). A `1` with `"ok":true` means it worked and the answer is no, or something was found: `check` and `links check` found problems, `review wait` ran out of time.
- When Filemark is quit while a command waits, the command ends with error code `app_closed`; a window closed under it gives `window_closed`.
- Commands that only read never start the app. Those that show or change something start it, in the background.
- `--background` leaves the window you are in at the front. Every command takes it; most never bring a window forward anyway.
- Two projects never share a name, capitals and accents aside. A name you give that is taken is refused; a name taken from a folder gets a number, like `Notes 2`.
- Left out, the project is the one of the folder you are in. `--project NAME` picks another. Where the help shows PROJECT as a word, `filemark files Garden` and `filemark files --project Garden` are the same.
- A file is a path from the folder you are in. `NAME/path` also finds a file in the project's folder that the sidebar lists as NAME: `filemark open guides/intro.md`. Commands that change a file want the full path; the error gives it.

```bash
cd ~/work/garden
filemark open docs/plan.md --background
filemark tasks --filter is:open --json
```

## Run anything else

Every entry of the command palette has an id, and `run` runs it:

```bash
filemark commands
filemark run theme --choices
filemark run theme dark
filemark run remove-folder drafts --yes
```

An entry that asks before it deletes runs only with `--yes`.

## The app and its windows

```bash
filemark app start
filemark app quit
filemark app data-folder
filemark window list
filemark window projects
filemark window settings editor
filemark window help github
filemark window reload
filemark window devtools
```

A project and its folders:

```bash
filemark project show Garden
filemark folder list Garden
filemark folder rename ~/photos/garden Pictures --project Garden
filemark folder rescan
```

`app quit` still asks in the window when text is not saved.

## Good to know

- Commands that work on a window (`view`, `note`, `fold`, `run` and some of `side`) need the project to be open. The message says which command opens it.
- The Mac's Share menu has no command: a person picks who gets the file.

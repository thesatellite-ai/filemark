# Get started

Make a project, put your folders in it, and read. Your files stay where they are; Filemark never copies or changes them unless you do something that writes.

## Make a project

A project is a name and any number of folders. Each project opens in its own window with its own tabs.

1. Press `⌘N`, or choose **New project** in the first window.
2. Type a name.
3. Drop folders on the box, or leave it empty and add them later.
4. Click **Create**.

To make a project from one folder at once, press `⌘O` and pick it, or drop the folder on the first window or on the app's icon in the Dock.

```bash
filemark project add ~/work/garden ~/notes/garden --name "Garden planner"
filemark project list
filemark project show garden
filemark project rename "Garden planner" Garden
```

`~/work/garden` and the names here are examples; use your own.

## Add folders and files to a project

- **A folder:** drop it on the project's window, or choose **File › Add Folder to This Project…**
- **One file:** drop it on the window. It joins the project by itself; the rest of its folder stays out until you add the folder.
- **Docs that are on GitHub:** copy the link and press `⌘V`. See [Folders from GitHub](./github.md).

```bash
filemark folder add ~/photos/garden --project Garden
filemark folder add ~/Downloads/seeds.md --project Garden
filemark folder list Garden
filemark folder rename ~/photos/garden Pictures --project Garden
filemark folder remove ~/photos/garden --project Garden
```

Removing a folder or a project only takes it out of Filemark. Nothing on disk is touched. (`filemark project remove Garden` does the same for a whole project.)

## Open a file

Click a file in the sidebar. One click shows it in a preview tab, which the next click uses again. Double-click to keep it open.

```bash
filemark open docs/plan.md
filemark open docs/plan.md:40
filemark open docs/plan.md --heading "Still to do"
```

The sidebar opens the folders around the file you read and scrolls to it. You can open and close folders by hand, or from the command line:

```bash
filemark files Garden
filemark folder expand ./docs
filemark folder collapse ./docs
```

## Files stay up to date

When a file changes on disk, its page changes by itself and stays at the line you were reading. New and deleted files show up in the sidebar. A dot after a name means the file changed since you last read it. Click **Mark all as read** at the bottom of the sidebar to clear the dots.

```bash
filemark file unread
filemark file mark-read docs/plan.md
filemark folder rescan
```

You need `folder rescan` only when a change did not show, for example on a network disk.

## Switch between projects

- Press `⌃R` and type a part of the name, or click the project's name at the top left.
- Press `⇧⌘O` to see all projects.
- Press `⇧⌘W` to close a project's window. Its tabs and your place in each file are there when you open it again.

```bash
filemark project open Garden
filemark project close Garden
filemark status
filemark window list
filemark window projects
filemark window reload Garden
```

## Find help

- `⌘/` opens Help. Type to search in the guides, features, keys and commands.
- `⇧⌘P` opens the command palette: everything the app can do, in one list.
- **Help › Guides** opens this list of guides.

```bash
filemark guide list
filemark guide show getting-started
filemark features folder
filemark shortcuts tab
filemark window help
```

## Good to know

- A project may have no folder yet.
- The same folder can be in more than one project.
- Reading commands answer from what is on disk and never start the app. Commands that open or change something start it.

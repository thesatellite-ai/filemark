# Playbook: set up a project with groups

**Intent:** "add my notes folder to the site project", "make a Filemark project for this repo", "make a tab group per topic", "keep the review tabs as they are".

## Steps

1. **See what exists.** A folder may already be in a project.

   ```bash
   filemark project list --json
   ```

   Each project has `id`, `name`, `open` and `folders` (`path`, `missing`).

2. **Make the project, or add a folder to one.**

   ```bash
   filemark project add ~/work/site --name Site --no-open
   filemark folder add ~/notes/site --project Site
   filemark folder list Site --json
   ```

   `project add` can take several folders at once. Adding the same folders again gives back the project that has them. `folder list` shows each folder's name in the sidebar and its number of files. Taking a folder out (`filemark folder remove ~/notes/site --project Site`) never touches the folder on disk.

   One file can be added without the rest of its folder: `filemark folder add ~/Downloads/brief.md --project Site`. `folder list --json` then shows that folder with `only`, the names it has in the project. `folder remove` with the file's path takes it out again.

3. **Make one group per topic.** Each starts with the files you name. `--no-open` keeps the group that is shown now.

   ```bash
   filemark group add Design --file docs/DESIGN.md --file docs/ADR.md --no-open --project Site
   filemark group add Release --file docs/RELEASE.md --no-open --project Site
   ```

   `--from-tabs` copies the tabs that are open now into the new group instead.

   Names are 1 to 60 characters, unique in the project without regard to capitals. Default can't be renamed, removed or locked.

4. **Lock a group whose tabs should not drift.** A locked group still lets the user open and close tabs, but it goes back to its saved tabs each time it is opened again. `group open --json` then has `savedTabsBack: true`: the changes made while it was shown are gone.

   ```bash
   filemark group lock Design --project Site
   ```

   To keep the present tabs of the shown locked group: `filemark group save --project Site` (`--json` answers `saved: true`).

5. **Check the result.**

   ```bash
   filemark group list Site --json
   ```

   Each group has its name, whether it is shown, whether it is locked, and its number of tabs.

## Switching and tidying

```bash
filemark group open Design --project Site
filemark group open 2 --project Site
filemark group move Release 2 --project Site
filemark group rename Release "Release 1.0" --project Site
filemark tab move docs/RELEASE.md --from-group "Release 1.0" --group Default --project Site
filemark group remove "Release 1.0" --project Site
```

`tab move --from-group A --group B` moves a tab between any two groups, shown or not; what the window shows stays as it is. Without `--from-group` the tab comes from the shown group. A locked group, on either end, takes part only while the window shows it, and keeps the change only after `filemark group save`; otherwise the move is refused (`invalid`) and the message says what to run first.

Removing a group never touches files, and does not ask first. Removing the shown group goes back to Default.

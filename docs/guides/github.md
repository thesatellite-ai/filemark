# Folders from GitHub

Read docs that are on GitHub without cloning them yourself. Filemark gets only what the link points to and keeps it up to date.

## Add from a link

1. On GitHub, copy the address of a repository, a folder or a file.
2. In a project, press `⌘V`. You can also drop the link on the window, paste it in the New project box, or choose **File › Add from GitHub…**
3. The files come in the background and show up in the sidebar.

A folder's link gets only that folder and the pictures its documents use. A file's link opens the file, at its line or heading.

```bash
filemark folder add https://github.com/acme/guides/tree/main/docs --project Garden
filemark project add https://github.com/acme/guides --name Guides
filemark github list
```

`acme/guides` is a made-up name; use your own link.

If a link fails, or takes too long:

```bash
filemark github jobs
filemark github retry 1
filemark github cancel 1
```

## Keep it up to date

The line under the folder's name shows the branch and the last update. Click it, then **Update now**.

Folders also update by themselves when their project opens, at most every ten minutes.

```bash
filemark github update
filemark github update Garden --json
filemark settings set github.auto-update off
```

## When you changed a file

A folder with a file you changed is not updated, so your text is never overwritten. The line says **not updated: you changed files**, and `github update` names them. Put your text somewhere else and bring the old text back, and updates go on. `github list` and `github update` also say how many files differ from GitHub right now, before any new change comes from GitHub.

An update from GitHub is not listed in [Needs you](./work-with-agents.md#needs-you): only edits by a program on your Mac are.

## Private repositories and several accounts

Filemark uses the accounts you are signed in with in the `gh` command, then your git login and SSH. It tries them and remembers, by name, which one worked. To add an account, run `gh auth login`.

To always use one account for an owner, choose Settings › **GitHub**, or:

```bash
filemark github accounts
filemark github use acme work
filemark github forget acme
filemark folder add acme/private-notes --account work --project Garden
```

For your own GitHub server, add its name first:

```bash
filemark settings set github.hosts git.example.com
```

## Good to know

- Filemark stores no password or token, and changes nothing in `gh` or git.
- Without a connection the files stay readable.
- A link to one commit always shows that commit and is never updated.
- Removing the folder deletes Filemark's copy from your Mac, unless you changed something in it or another project uses it.
- Filemark only reads from GitHub. It never pushes.

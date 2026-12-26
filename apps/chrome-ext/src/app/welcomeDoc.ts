// Embedded welcome document shown on first run / when no file is open. It
// doubles as a live feature showcase AND an implicit smoke test: if rendering
// breaks, this page looks wrong. Keep it current with shipped features.
// (The version is surfaced in the toolbar brand, not here — see TopBar.)

import { BASICS } from "./markdownExamples";

export const WELCOME_DOC = `---
title: Welcome to Filemark
description: A local-first viewer that renders markdown, JSON, CSV, and SQL/Prisma/DBML schemas in Chrome. Drop a file or open a folder to replace this page.
tags: [markdown, mdx, json, csv, schema, chrome-extension]
---

# Welcome to Filemark

A local-first viewer that turns files Chrome would otherwise download or show as plain text into rich, interactive views — **100% in your browser, nothing uploaded.**

<callout type="tip" title="Quick start">

- Drag &amp; drop \`.md\` / \`.json\` / \`.csv\` / \`.sql\` files anywhere on this window
- Click **Open Folder** (top-right) to load a whole directory
- <kbd>⌘K</kbd> to search across every loaded file
- Click the **rocket** (top-right) to finish setup — enable rendering of local \`file://\` files and remote URLs

</callout>

<callout type="warning" title="One-time setup to render local files">

To open local files by double-clicking them in Finder/Explorer, visit \`chrome://extensions\`, open Filemark's **Details**, and turn on **"Allow access to file URLs."** The rocket button walks you through it. Until then, drag-drop and Open Folder still work.

</callout>

## What it opens

| Format | Viewer | What you get |
| ------ | ------ | ------------ |
| \`.md\` · \`.mdx\` | \`@filemark/mdx\` | Full GFM + interactive components |
| \`.json\` · \`.jsonc\` | \`@filemark/json\` | Collapsible tree, 9 themes, copy on any node |
| \`.csv\` · \`.tsv\` | \`@filemark/csv\` | Sortable, filterable datagrid |
| \`.sql\` · \`.prisma\` · \`.dbml\` | \`@filemark/schema\` | Interactive ER diagram |

## Markdown features on this page

- **GitHub-flavored markdown** — tables, task lists, strikethrough, autolinks, footnotes
- **Syntax highlighting** via Shiki, sharing a theme with the rest of the UI
- **KaTeX math**, inline and block
- **Emoji shortcodes** — \`:rocket:\` → :rocket:, \`:tada:\` → :tada:
- **Interactive components** — callouts, tabs, details, stats, ADRs, datagrids, kanban boards, charts, mindmaps, ER diagrams
- **Markdown-native tasks** — checkboxes persist per file; group into boards and timelines

## Code

${BASICS.code}

## Math

${BASICS.math}

## A datagrid from CSV

${BASICS.datagrid}

## Task list — try clicking these

${BASICS.tasks}

## Callouts

${BASICS.callouts}

## Collapsible details

${BASICS.details}

## Keyboard shortcuts

| Shortcut | Action |
| -------- | ------ |
| <kbd>⌘K</kbd> | Open search palette |
| <kbd>⌘B</kbd> | Toggle sidebar |
| <kbd>[</kbd> | Previous file |
| <kbd>]</kbd> | Next file |
| <kbd>Esc</kbd> | Close palette / panel |

## Author with AI

Filemark ships an **AI skill** — one Markdown file that teaches Claude Code, Cursor, or Codex every component, the task DSL, and the gotchas, so your agent can write kanban boards, charts, and ER diagrams straight into your docs.

~~~bash
npx skills add thesatellite-ai/filemark
~~~

<callout type="tip" title="Learn more">

See how it works at https://khanakia.com/apps/filemark/ai — or read the skill directly at https://github.com/thesatellite-ai/filemark/blob/main/skills/filemark/SKILL.md

</callout>

## Links

- **Website + live demo** — https://khanakia.com/apps/filemark/
- **Author docs with AI** — https://khanakia.com/apps/filemark/ai
- **Report an issue / support** — https://github.com/thesatellite-ai/filemark/issues

Drop a file to replace this page — or keep exploring.
`;

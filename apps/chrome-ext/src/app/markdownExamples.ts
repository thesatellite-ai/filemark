/** Short pieces of markdown that show what the viewer can do. The welcome
 *  document is built from the first ones; a help page can list them all. */

export const BASICS = {
  code: `~~~typescript
interface ViewerProps {
  content: string;
  file: FileRef;
  storage?: StorageAdapter;
  assets?: AssetResolver;
}

export function MDXViewer(props: ViewerProps) {
  return <article className="fv-mdx-body">{/* … */}</article>;
}
~~~`,
  math: `Inline: $E = mc^2$. Block:

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}
$$`,
  datagrid: `\`\`\`csv type:status=status type:owner=avatar title="Try sorting / filtering"
name,status,owner,score
Parser,done,Ada,5
Viewer,wip,Grace,4
Docs,todo,Linus,3
\`\`\``,
  tasks: `- [x] Ship the markdown viewer
- [x] Ship JSON / CSV / schema viewers
- [x] Per-site activation rules
- [x] Emoji + math rendering
- [ ] Your turn — drop a file to replace this page`,
  callouts: `<callout type="note">

A plain note. Use these to highlight important context.

</callout>

<callout type="danger">

Danger styling for things users shouldn't miss.

</callout>`,
  details: `<details summary="Click to expand">

Hidden content goes here. Markdown inside works **with blank lines**.

- Bullet one
- Bullet two

</details>`,
};

export interface MarkdownExample {
  title: string;
  source: string;
}

export const MARKDOWN_EXAMPLES: MarkdownExample[] = [
  {
    title: "Tasks, with owner, priority and due date",
    source: `- [ ] Write the release notes @ada !p1 ~2030-05-10 #docs
- [/] Test the installer @grace !p0
- [x] Pick a name @linus`,
  },
  {
    title: "Task board and counts",
    source: `- [ ] Write the release notes @ada !p1
- [/] Test the installer @grace !p0
- [x] Pick a name @linus

<TaskStats md></TaskStats>

<Kanban md group-by="status" title="By status"></Kanban>`,
  },
  {
    title: "Task states",
    source: `- [ ] To do
- [/] In progress
- [x] Done
- [!] Blocked
- [?] Open question
- [-] Cancelled`,
  },
  { title: "Callouts", source: BASICS.callouts },
  {
    title: "Callouts, the GitHub way",
    source: `> [!NOTE]
> Also TIP, IMPORTANT, WARNING and CAUTION.
>
> - Lists and code work inside`,
  },
  { title: "Collapsible details", source: BASICS.details },
  {
    title: "Tabs",
    source: `<Tabs>
  <Tab label="Mac">

  Drag the app to Applications.

  </Tab>
  <Tab label="Linux">

  Unpack the archive.

  </Tab>
</Tabs>`,
  },
  {
    title: "Table",
    source: `| Format | Shown as |
| ------ | -------- |
| CSV    | A table you can sort and filter |
| SQL    | A diagram of the tables |`,
  },
  { title: "Table from CSV, with sorting and filters", source: BASICS.datagrid },
  {
    title: "Charts: bar, line, pie, area, scatter, funnel, radar",
    source: `\`\`\`bar x=region y=revenue title="Revenue by region"
region,revenue
North,9380
South,10650
East,10860
\`\`\``,
  },
  {
    title: "Numbers at a glance",
    source: `<Stats>
  <Stat title="Readers" value="1,284" delta="+12%" description="this month" />
  <Stat title="Open tasks" value="7" delta="-3" intent="success" />
</Stats>`,
  },
  {
    title: "Mermaid diagram",
    source: `\`\`\`mermaid
flowchart LR
  Draft --> Review --> Done
  Review --> Draft
\`\`\``,
  },
  {
    title: "Mind map",
    source: `\`\`\`mindmap Release
- Release
  - Docs
    - Notes
    - Screenshots
  - Tests
\`\`\``,
  },
  {
    title: "Database diagram from SQL, Prisma or DBML",
    source: `\`\`\`sql
CREATE TABLE author (id INT PRIMARY KEY, name TEXT);
CREATE TABLE book (id INT PRIMARY KEY, title TEXT, author_id INT REFERENCES author(id));
\`\`\``,
  },
  {
    title: "Decision record",
    source: `<ADR status="accepted" id="ADR-007" date="2030-04-23" title="Keep files on disk">

### Decision

The files stay where they are.

</ADR>`,
  },
  { title: "Code", source: BASICS.code },
  {
    title: "Math, between double dollar signs",
    source: `The energy is $$E = mc^2$$ for a body at rest.

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}
$$`,
  },
];

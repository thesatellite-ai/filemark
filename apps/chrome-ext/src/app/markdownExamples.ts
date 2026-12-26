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

/** A small picture for the image examples, so they need no network. */
const SQUARE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="#93c5fd"/><rect x="60" y="40" width="120" height="80" fill="#1d4ed8"/></svg>')}`;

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
  {
    title: "Kanban board from a CSV block",
    source: `\`\`\`kanban group-by=status card-title=title
id,title,status,owner
1,Write the guide,done,Ada
2,Test the installer,wip,Grace
3,Pick a name,todo,Linus
\`\`\``,
  },
  {
    title: "Task list, filtered",
    source: `- [ ] Write the release notes @ada !p1
- [x] Pick a name @linus
- [ ] Test the installer @grace !p0

<TaskList md filter="is:open" sort="priority:asc" title="Still open"></TaskList>`,
  },
  {
    title: "Task timeline",
    source: `- [ ] Write the guide @ada ~2030-05-10
- [ ] Test the installer @grace ~2030-05-20

<TaskTimeline md lane="owner" title="Who does what, when"></TaskTimeline>`,
  },
  {
    title: "Links to other files and headings",
    source: `See [the setup](./setup.md#install) or [[Guide]] and [[Guide#Setup|the setup part]].

<Backlinks title="Linked from" empty="No document of this project links here yet."></Backlinks>`,
  },
  {
    title: "Front matter",
    source: `---
title: Release plan
owner: Ada
tags: [release, docs]
---

# Release plan`,
  },
  {
    title: "Emoji by name",
    source: `Shipped :rocket: and tested :white_check_mark:`,
  },
  {
    title: "Status chip, reading time, last updated",
    source: `<DocStatus state="review" owner="ada" updated="2030-04-25" note="waiting for Grace"></DocStatus> <ReadingTime></ReadingTime>

<LastUpdated date="2030-04-25" by="ada"></LastUpdated>`,
  },
  {
    title: "Badges",
    source: `Datagrid <Badge tone="success">stable</Badge> Voice notes <Badge tone="warn">beta</Badge> Old export <Badge tone="danger">removed</Badge>`,
  },
  {
    title: "Planning documents: press release, RFC, pitch, post-mortem, meeting, daily",
    source: `<DocBlock kind="rfc" title="Keep tabs per group" date="2030-04-24" author="ada">

### Context

People switch between tasks and lose their tabs.

### Proposal

Each group keeps its own tabs.

</DocBlock>`,
  },
  {
    title: "Objectives and key results",
    source: `<OKRtree>

<Objective title="Make reading faster" owner="ada" due="2030-09-30">

<KR title="Open a 1 MB file in 0.5 s" current="0.7" target="0.5" inverse></KR>
<KR title="Weekly readers" current="6200" target="10000"></KR>

</Objective>

</OKRtree>`,
  },
  {
    title: "Weighted decision table",
    source: `<WeightedScore title="Pick the next step">

<Criterion name="Impact" weight="3"></Criterion>
<Criterion name="Effort" weight="2" inverse></Criterion>

<Option name="Add a cache" scores="3,2"></Option>
<Option name="Rewrite the parser" scores="5,5" note="High risk"></Option>

</WeightedScore>`,
  },
  {
    title: "Two-by-two grid",
    source: `<Matrix2x2 x-axis="Effort" y-axis="Impact" title="What to do first">

<Item x="0.2" y="0.9">Better search</Item>
<Item x="0.8" y="0.8">Sync</Item>
<Item x="0.7" y="0.2">New icons</Item>

</Matrix2x2>`,
  },
  {
    title: "Timeline with lanes",
    source: `<Timeline title="Spring" from="2030-03-01" to="2030-05-31">

<Event date="2030-03-15" lane="design" title="Mocks"></Event>
<Event date="2030-04-01" end="2030-04-30" lane="build" title="Build"></Event>
<Event date="2030-05-20" lane="ship" title="Release" highlight></Event>

</Timeline>`,
  },
  {
    title: "Five whys",
    source: `<FiveWhys problem="The release was late">

<Why>The installer failed its test.</Why>
<Why>The test machine had an old system.</Why>
<Why>Nobody owns the test machine.</Why>

</FiveWhys>`,
  },
  {
    title: "Roadmap: now, next, later",
    source: `<Roadmap title="Roadmap">

<Lane name="Now">

- Tab groups

</Lane>

<Lane name="Next" tone="info">

- Find in page

</Lane>

<Lane name="Later" tone="muted">

- Sync

</Lane>

</Roadmap>`,
  },
  {
    title: "Decision tree",
    source: `<DecisionTree question="Move the docs now?">

<Branch label="yes">One team at a time.</Branch>
<Branch label="no">Wait for the next release.</Branch>

</DecisionTree>`,
  },
  {
    title: "Steps",
    source: `<Steps>

<Step title="Open a folder">

Drop it on the window.

</Step>

<Step title="Read">

Pick a file in the sidebar.

</Step>

</Steps>`,
  },
  {
    title: "Cards",
    source: `<Cards cols="2">

<DocCard icon="📦" title="Install" href="#install" badge="5 min">
Four steps to your first page.
</DocCard>

<DocCard icon="📊" title="Tables" href="#tables">
Sort and filter any CSV.
</DocCard>

</Cards>`,
  },
  {
    title: "API endpoint",
    source: `<APIEndpoint method="POST" path="/v1/notes" auth="bearer" title="Add a note" base="https://api.example.com">

\`\`\`json
{ "text": "Read chapter 2" }
\`\`\`

</APIEndpoint>`,
  },
  {
    title: "Glossary words",
    source: `<Define term="project">A set of folders that open together in one window.</Define>

Each project keeps its own tabs.`,
  },
  {
    title: "Activity grid",
    source: `<Heatmap title="Pages written" year="2030">
day,pages
2030-01-04,3
2030-02-03,7
2030-03-16,8
2030-04-01,2
</Heatmap>`,
  },
  {
    title: "Small trend lines",
    source: `Readers this week <Sparkline data="3,5,4,7,6,8,9"></Sparkline> and errors <Sparkline data="9,7,6,4,4,3,2" type="bar" color="rose"></Sparkline>`,
  },
  {
    title: "Footnotes",
    source: `Filemark only reads your files.<Footnote>It keeps its own data, such as stars and tabs, in a folder of its own.</Footnote>`,
  },
  {
    title: "Quotes",
    source: `<Testimonials cols="2">

<PullQuote author="Ada" role="writer">
I read my plans here every morning.
</PullQuote>

<PullQuote author="Grace" role="tester">
The tables alone are worth it.
</PullQuote>

</Testimonials>`,
  },
  {
    title: "Image with pins",
    source: `<AnnotatedImage src="${SQUARE}" alt="A square" caption="Click a pin.">

<Hotspot x="0.3" y="0.3" label="Corner">The top left corner.</Hotspot>

</AnnotatedImage>`,
  },
  {
    title: "Image that opens full size",
    source: `<Lightbox src="${SQUARE}" alt="A square"></Lightbox>`,
  },
  {
    title: "Pull request, issue and commit cards",
    source: `<PRCard repo="example/notes" number="42" state="merged" title="Add tab groups" author="ada"></PRCard>

<IssueCard repo="example/notes" number="13" state="open" title="Search misses accents" author="grace"></IssueCard>

<CommitCard repo="example/notes" sha="59a1912f8" date="2030-04-25" title="Fix the mind map size" author="linus"></CommitCard>`,
  },
  {
    title: "File tree",
    source: `<FileTree>
notes/
  plans/
    spring.md
  ideas.md
  README.md
</FileTree>`,
  },
  {
    title: "Settings table for environment variables",
    source: `<EnvVarsTable>

<Env name="DATABASE_URL" type="url" required secret>
Where the database is.
</Env>

<Env name="LOG_LEVEL" type="enum" default="info">
One of debug, info, warn or error.
</Env>

</EnvVarsTable>`,
  },
  {
    title: "Slides",
    source: `<Carousel>

<Slide title="Open">
Drop a folder on the window.
</Slide>

<Slide title="Read">
Pick a file in the sidebar.
</Slide>

</Carousel>`,
  },
  {
    title: "Gauge",
    source: `<Gauge value="72" label="Tests passing" unit="%" target="80" thresholds="40,70"></Gauge>`,
  },
  {
    title: "Treemap",
    source: `<Treemap height="220">
name,value,group
Guides,45,docs
Plans,21,docs
Tests,30,code
App,60,code
</Treemap>`,
  },
  {
    title: "Quiz and poll",
    source: `<Quiz question="Which key opens Help?">

<Choice correct>⌘/</Choice>
<Choice>⌘H</Choice>

</Quiz>

<Poll id="help-example" question="Which part do you use most?">

<PollOption>Tasks</PollOption>
<PollOption>Tables</PollOption>

</Poll>`,
  },
  {
    title: "Callout with a link, author, package",
    source: `<CalloutWithAction tone="info" title="New here?" action="Read the guide" href="https://example.com/guide">
Start with the guide.
</CalloutWithAction>

<AuthorCard name="Ada" role="writer" github="ada">
Writes the guides.
</AuthorCard>

<PackageBadge name="@example/notes" type="npm" version="1.2.0" license="MIT"></PackageBadge>`,
  },
  {
    title: "Summary slot",
    source: `<AISummary status="pending"></AISummary>`,
  },
  {
    title: "Video",
    source: `<VideoEmbed src="https://www.youtube.com/watch?v=aqz-KE-bpKQ" title="A short film"></VideoEmbed>`,
  },
];

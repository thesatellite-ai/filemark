/** The viewer's components, as a document writes them. The check knows a tag by these; a test holds them to the viewer's own list. */
export const COMPONENTS = [
  "Callout", "Tabs", "Tab", "Details", "Stats", "Stat", "ADR", "DocStatus", "Backlinks", "MindMap", "OKRtree", "Objective", "KR", "DocBlock",
  "WeightedScore", "Criterion", "Option", "Matrix2x2", "Item", "Timeline", "Event", "ReadingTime", "FiveWhys", "Why", "Roadmap", "Lane",
  "DecisionTree", "Branch", "Steps", "Step", "Badge", "LastUpdated", "EditThisPage", "VideoEmbed", "Cards", "DocCard", "Diff", "APIEndpoint",
  "Define", "Heatmap", "AnnotatedImage", "Hotspot", "PullQuote", "Testimonials", "Sparkline", "Footnote", "PRCard", "IssueCard", "CommitCard",
  "FileTree", "EnvVarsTable", "Env", "Lightbox", "Carousel", "Slide", "Gauge", "Treemap", "Quiz", "Choice", "Poll", "PollOption", "AISummary",
  "CalloutWithAction", "AuthorCard", "PackageBadge", "Chart", "Kanban", "TaskList", "TaskStats", "TaskTimeline", "Datagrid",
] as const;

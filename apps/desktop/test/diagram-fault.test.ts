import { testHome } from "./headlessHome";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { answerOffline } from "../src/cli/offline";
import { parseCommandLine } from "../src/cli/parse";
import { AppState } from "../src/main/state";
import type { CheckAnswer } from "../src/shared/requests/review";

void testHome;
const T = "```";

// Real diagrams through the real mermaid: its line is one too many at the end
// of a line, and it leaves out front matter and comments before it counts.
const CASES: Record<string, { lines: string[]; at: number; says: RegExp }> = {
  "a bracket left open on the last line": { lines: ["graph TD", "  A[Broken --> B"], at: 2, says: /In “A\[Broken --> B” the \[ is never closed\. Add \]/ },
  "and in the middle": { lines: ["graph TD", "  A[Broken --> B", "  B --> C", "  C --> D"], at: 2, says: /the \[ is never closed/ },
  "a round one": { lines: ["graph TD", "  A(Broken --> B", "  C --> D"], at: 2, says: /the \( is never closed\. Add \)/ },
  "a quote": { lines: ["graph TD", '  A["x] --> B', "  C --> D"], at: 2, says: /the " is never closed/ },
  "a label": { lines: ["graph TD", "  A -->|yes B", "  B --> C"], at: 2, says: /the \| is never closed/ },
  "brackets in a text": { lines: ["graph TD", "  A[f(x)] --> B", "  B --> C"], at: 2, says: /holds a \(\. Put the whole text in quotes/ },
  "two arrows": { lines: ["graph TD", "  B --> C", "  A --> --> B"], at: 3, says: /this is not expected: “--> B”/ },
  "an arrow to nowhere": { lines: ["graph TD", "  A -->", ""], at: 2, says: /stops too early/ },
  "a block without its end": { lines: ["graph TD", " subgraph one", "  A --> B"], at: 2, says: /“subgraph one” opens a block that is never closed/ },
  "a loop without its end": { lines: ["sequenceDiagram", "  A->>B: hi", "  loop daily", "  B->>A: yes"], at: 3, says: /“loop daily” opens a block/ },
  "something called end": { lines: ["graph TD", "  A --> end", "  B --> C"], at: 2, says: /word end closes a block/ },
  "an end too many": { lines: ["graph TD", " A-->B", " end", " C-->D"], at: 3, says: /closes nothing/ },
  "a message without text": { lines: ["sequenceDiagram", "  Alice->>Bob", "  Bob->>Alice: hi"], at: 2, says: /stops too early/ },
  "an unknown kind": { lines: ["graf TD", "  A --> B"], at: 1, says: /names no kind of diagram: “graf TD”/ },
  "after a comment": { lines: ["%% a note", "graph TD", "  A[Broken --> B"], at: 3, says: /never closed/ },
  "after front matter": { lines: ["---", "title: x", "---", "graph TD", "  A[Broken --> B"], at: 5, says: /never closed/ },
  "after empty lines": { lines: ["", "", "graph TD", "", "  A[Broken --> B"], at: 5, says: /never closed/ },
  "a kind of its own parser": { lines: ["pie", '  "a" : x'], at: 2, says: /“"a" : x”/ },
};

test("a diagram that can't be drawn: its own line, and words for the one who wrote it", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-diagram-")));
  const site = join(root, "site");
  mkdirSync(site);
  const names = Object.keys(CASES);
  names.forEach((name, i) => writeFileSync(join(site, `${i}.md`), ["# D", "", `${T}mermaid`, ...CASES[name]!.lines, T, ""].join("\n")));
  const state = new AppState(join(root, "home"));
  state.addProject([site], "Site");
  state.settings.close();
  const parsed = parseCommandLine(["check", "--project", "Site"]) as Extract<ReturnType<typeof parseCommandLine>, { kind: "request" }>;
  const answer = await answerOffline(parsed.request, join(root, "home"));
  assert.ok(answer.ok, JSON.stringify(answer));
  const { problems } = answer.data as CheckAnswer;
  names.forEach((name, i) => {
    const own = problems.filter((p) => p.path === join(site, `${i}.md`));
    assert.equal(own.length, 1, `${name}: ${JSON.stringify(own)}`);
    // Three lines come before the diagram's first one.
    assert.equal(own[0]!.line, CASES[name]!.at + 3, `${name}: ${own[0]!.message}`);
    assert.match(own[0]!.message, CASES[name]!.says, name);
    assert.ok(!/Expecting|got '|\b(?:SQE|NODE_STRING|NEWLINE|STADIUMEND|EOF|TXT)\b/.test(own[0]!.message), `${name}: parser names in ${own[0]!.message}`);
  });
});

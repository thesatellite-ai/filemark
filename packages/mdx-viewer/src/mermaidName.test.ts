import { describe, expect, it } from "vitest";
import { mermaidName } from "./mermaidName";

describe("the name of a Mermaid diagram", () => {
  it("takes the title from the front matter", () => {
    expect(mermaidName('---\ntitle: "Order flow"\n---\nflowchart LR\n  a --> b')).toEqual({ title: "Order flow", name: "flowchart" });
  });
  it("takes the title a diagram has in its own words", () => {
    expect(mermaidName('pie showData title Pets we have\n "Dogs": 3')).toEqual({ title: "Pets we have", name: "pie-chart" });
    expect(mermaidName("gantt\n  title Launch\n  section A")).toEqual({ title: "Launch", name: "gantt-chart" });
    expect(mermaidName('xychart-beta\n title "Sales"\n line [1,2]')).toEqual({ title: "Sales", name: "xy-chart" });
  });
  it("does not take a node called title", () => {
    expect(mermaidName("graph TD\n title --> page")).toEqual({ name: "flowchart" });
  });
  it("skips comments and settings before the diagram", () => {
    expect(mermaidName("%%{init: {'theme':'dark'}}%%\n%% a note\nsequenceDiagram\n A->>B: hi")).toEqual({ name: "sequence-diagram" });
  });
  it("calls the rest a diagram", () => {
    expect(mermaidName("")).toEqual({ name: "diagram" });
    expect(mermaidName("something new")).toEqual({ name: "diagram" });
  });
});

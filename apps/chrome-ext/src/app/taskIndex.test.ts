import { beforeEach, describe, expect, it } from "vitest";
import { useTaskIndex } from "./taskIndex";

const index = () => useTaskIndex.getState();
const texts = (source: string) => {
  index().indexFile("f", source, "a.md", "a.md");
  return index().tasksFor("f").map((t) => t.text);
};

beforeEach(() => index().clearAll());

describe("which lines are tasks", () => {
  it("reads every state, nested too", () => {
    expect(texts("- [ ] a\n  - [/] b\n    - [-] c\n* [x] d\n+ [!] e\n- [?] f")).toEqual(["a", "b", "c", "d", "e", "f"]);
  });

  it.each([
    ["a fence", "```\n- [ ] no\n```"],
    ["a fence with a language", "```md\n- [ ] no\n```"],
    ["a tilde fence", "~~~\n- [ ] no\n```\n- [ ] no\n~~~"],
    ["a longer fence around a tasks fence", "````md\n```tasks\n- [ ] no\n```\n- [ ] no\n````"],
    ["a fence inside a list item", "- item\n\n  ```\n  - [ ] no\n  ```"],
    ["a fence on a bullet's own line", "- ```\n  - [ ] no\n  ```"],
    ["an indented code block", "Text\n\n    - [ ] no\n\t- [ ] no"],
  ])("skips %s and goes on after it", (_name, source) => {
    expect(texts(`${source}\n\nText\n\n- [ ] yes`)).toEqual(["yes"]);
  });

  it("keeps deeply indented tasks of a list", () => {
    expect(texts("- [ ] a\n    - [ ] b\n        - [ ] c\n\n1. one\n    - [ ] d")).toEqual(["a", "b", "c", "d"]);
    expect(texts("- one\nmore of it\n    - [ ] a")).toEqual(["a"]);
  });

  it("still reads a tasks fence", () => {
    expect(texts("```tasks default-owner=ada\n- [ ] a\n```\n- [ ] b")).toEqual(["a", "b"]);
  });

  it("ends a fence that was left open when its list item ends", () => {
    expect(texts("- item\n  ```\n  - [ ] no\n\nText\n\n- [ ] yes")).toEqual(["yes"]);
  });

  it("keeps the subtasks after a task's code", () => {
    index().indexFile("f", "- [ ] a\n  ```\n  - [ ] no\n  ```\n  - [ ] b", "a.md", "a.md");
    const [a, b] = index().tasksFor("f");
    expect(b?.parentId).toBe(a?.id);
  });
});

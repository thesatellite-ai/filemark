import { beforeAll, describe, expect, it } from "vitest";
import { loadKeyLabels } from "../../src/renderer/src/keys";
import { rankedFeatures, rankedShortcuts, shortcutRows } from "../../src/renderer/src/helpSearch";
import { keyOrText } from "../../src/shared/features/search";

// The Help page's search: one key finds that key first, as filemark shortcuts does.

const search = (query: string) => keyOrText(query, undefined, shortcutRows().flatMap((r) => r.keys));

describe("a Help search that is one key", () => {
  // The letters on the keys, as the window loads them.
  beforeAll(() => loadKeyLabels());

  it("finds the key, not the words", () => {
    expect(rankedShortcuts(search("]")).map((r) => r.id)).toEqual(["next-tab"]);
    expect(rankedShortcuts(search("[")).map((r) => r.id)).toEqual(["previous-tab"]);
    expect(rankedShortcuts(search("R")).map((r) => r.id)).toEqual(["raw"]);
    expect(rankedFeatures(search("]"), "]").length).toBeGreaterThan(0);
  });

  it("keeps words as words", () => {
    expect(rankedShortcuts(search("tab")).length).toBeGreaterThan(3);
  });

  it("finds a key inside 'or' keys", () => {
    expect(rankedFeatures(search("F4"), "F4").length).toBeGreaterThan(0);
  });
});

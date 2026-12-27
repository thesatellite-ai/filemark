import { afterEach, describe, expect, it, vi } from "vitest";
import { mayRead, readPictureFor } from "./pictureMessage";

const FILE_PAGE = "file:///docs/plan.md";
const WEB_PAGE = "https://example.com/plan.md";

afterEach(() => vi.unstubAllGlobals());
const answerWith = (body: string, type: string) => {
  const fetched = vi.fn(async () => new Response(body, { headers: { "content-type": type } }));
  vi.stubGlobal("fetch", fetched);
  return fetched;
};

describe("a picture read for a page", () => {
  it("never gives a web page a file of this computer", async () => {
    const fetched = answerWith("x", "image/png");
    expect(mayRead("file:///docs/a.png", WEB_PAGE)).toBe(false);
    expect(await readPictureFor("file:///docs/a.png", WEB_PAGE)).toEqual({ error: "not allowed" });
    expect(await readPictureFor("file:///docs/a.png", undefined)).toEqual({ error: "not allowed" });
    expect(fetched).not.toHaveBeenCalled();
  });

  it("reads web pictures for any page, and files for a file page", () => {
    expect(mayRead("https://example.com/a.png", WEB_PAGE)).toBe(true);
    expect(mayRead("file:///docs/a.png", FILE_PAGE)).toBe(true);
    for (const url of ["chrome://settings", "javascript:alert(1)", "data:image/png,x", 5, null]) expect(mayRead(url, FILE_PAGE)).toBe(false);
  });

  it("gives back pictures only, and sends no cookies", async () => {
    let fetched = answerWith("abc", "image/png");
    expect(await readPictureFor("https://example.com/a.png", WEB_PAGE)).toEqual({ dataUrl: "data:image/png;base64,YWJj" });
    expect(fetched).toHaveBeenCalledWith("https://example.com/a.png", { credentials: "omit" });
    fetched = answerWith("private", "text/html");
    expect(await readPictureFor("https://example.com/a.png", WEB_PAGE)).toEqual({ error: "not a picture" });
  });
});

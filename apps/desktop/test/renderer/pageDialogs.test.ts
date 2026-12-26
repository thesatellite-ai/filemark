import { afterEach, describe, expect, it, vi } from "vitest";
import { type PageDialogAsk, pageDialogAnswer, replacePageDialogs } from "../../src/shared/pageDialogs";

const original = { alert: window.alert, confirm: window.confirm, prompt: window.prompt, print: window.print };
afterEach(() => Object.assign(window, original));

/** The preload hands the function over as text, as executeInMainWorld does. */
const asSentToPage = (): typeof replacePageDialogs => new Function(`return ${replacePageDialogs.toString()}`)() as typeof replacePageDialogs;

describe("a hidden app's page dialogs", () => {
  it.each([["as written", replacePageDialogs], ["as sent to the page", asSentToPage()]])("ask the main process instead of the Mac (%s)", (_, replace) => {
    const ask = vi.fn<PageDialogAsk>(() => null);
    replace(ask);
    expect(window.confirm("Add its folder?")).toBe(false);
    expect(window.prompt("Name?")).toBeNull();
    window.alert("Done");
    window.print();
    expect(ask.mock.calls).toEqual([["confirm", "Add its folder?"], ["prompt", "Name?"], ["alert", "Done"], ["print", ""]]);
  });

  it("an answer set by the test is OK, and what prompt returns", () => {
    replacePageDialogs((kind) => pageDialogAnswer(kind, "Notes"));
    expect(window.confirm("Delete?")).toBe(true);
    expect(window.prompt("Name?")).toBe("Notes");
  });

  it("no answer set is Cancel; alert and print answer nothing", () => {
    expect(pageDialogAnswer("confirm", undefined)).toBeNull();
    expect(pageDialogAnswer("prompt", "")).toBeNull();
    expect(pageDialogAnswer("alert", "ok")).toBeNull();
    expect(pageDialogAnswer("print", "ok")).toBeNull();
  });
});

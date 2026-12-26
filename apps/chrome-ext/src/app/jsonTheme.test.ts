import { describe, it, expect } from "vitest";
import { jsonViewTheme } from "@filemark/json";
import { DEFAULT_SETTINGS, mergeSettings } from "./settings";

describe("JSON view colours", () => {
  it("follow the app theme when nothing was chosen", () => {
    const theme = mergeSettings({}).json.theme;
    expect(theme).toBe("auto");
    expect(jsonViewTheme(theme, "dark")).toBe("githubDark");
    expect(jsonViewTheme(theme, "neon")).toBe("githubDark");
    expect(jsonViewTheme(theme, "light")).toBe("classic");
    expect(jsonViewTheme(theme, "sepia")).toBe("classic");
  });

  it("keep a theme the user picked, in any app theme", () => {
    expect(jsonViewTheme("monokai", "light")).toBe("monokai");
    expect(jsonViewTheme("classic", "dark")).toBe("classic");
  });

  it("default settings show the same light look as before", () => {
    expect(jsonViewTheme(DEFAULT_SETTINGS.json.theme, "light")).toBe("classic");
  });
});

describe("one-time move of a stored classic (the old default)", () => {
  // Settings saved before "auto" existed have no jsonThemeMoved flag.
  const old = (theme: string) => ({ json: { theme } }) as never;

  it("old saved classic becomes auto; another theme stays", () => {
    expect(mergeSettings(old("classic")).json.theme).toBe("auto");
    expect(mergeSettings(old("nord")).json.theme).toBe("nord");
  });

  it("never saved: auto", () => {
    expect(mergeSettings(null).json.theme).toBe("auto");
  });

  it("classic picked after the move stays, after a save and a restart", () => {
    const moved = mergeSettings(old("classic"));
    // The Settings page saves the whole object, flag included.
    const saved = JSON.parse(JSON.stringify({ ...moved, json: { ...moved.json, theme: "classic" } }));
    expect(mergeSettings(saved).json.theme).toBe("classic");
    expect(mergeSettings(JSON.parse(JSON.stringify(mergeSettings(saved)))).json.theme).toBe("classic");
  });
});

import { useSettings } from "@/app/settings";
import { useLibrary } from "@/app/store";
import type { Command } from "../commands";
import { focusBreadcrumbs } from "./Breadcrumbs";

const on = (): boolean => useSettings.getState().settings.breadcrumbs;
const hasFile = (): boolean => useLibrary.getState().activeFileId !== null;

/** The breadcrumbs above the document, by keyboard and from the palette. */
export const BREADCRUMB_COMMANDS: Command[] = [
  {
    id: "focus-breadcrumbs",
    title: "Go to the breadcrumbs",
    group: "View",
    codes: ["Mod+Shift+Period"],
    keywords: ["path", "folder", "heading", "navigate", "neighbours"],
    when: () => hasFile() && on() && !useLibrary.getState().fullscreen,
    run: focusBreadcrumbs,
  },
  {
    id: "toggle-breadcrumbs",
    title: () => (on() ? "Hide the breadcrumbs" : "Show the breadcrumbs"),
    group: "View",
    keywords: ["path", "line above the document"],
    run: () => void useSettings.getState().patch({ breadcrumbs: !on() }),
  },
];

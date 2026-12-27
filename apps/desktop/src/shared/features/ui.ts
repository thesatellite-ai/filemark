import type { Feature } from "./types";

/** `filemark ui`. See types.ts for the format. */
export const uiFeatures: Feature[] = [
  {
    id: "ui-commands",
    area: "Agents",
    title: "Use the window from the command line",
    guide: "drive-the-window",
    text: "filemark ui lists what a window shows as text, with a short name for every control, and clicks, types, drags and presses keys there as you would. It works while the window is covered, hidden or minimised: nothing comes forward, and your mouse, keyboard and clipboard stay yours. What the app asks before it deletes or removes something is answered Cancel, unless the command says --yes.",
    cli: ["ui snapshot", "ui state", "ui windows", "ui click", "ui type", "ui select", "ui press", "ui scroll", "ui hover", "ui drag", "ui wait", "ui screenshot"],
    since: "0.1.3",
    words: ["automation", "drive", "control", "screenshot", "picture", "robot", "test", "script", "click", "accessibility", "snapshot"],
  },
];

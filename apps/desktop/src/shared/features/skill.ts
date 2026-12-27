import type { Feature } from "./types";

/** Features built by skill. See types.ts for the format. */
export const skillFeatures: Feature[] = [
  {
    id: "agent-guides",
    guide: "work-with-agents#give-an-agent-the-command",
    area: "Agents",
    title: "Guides for agents",
    text: "The filemark command carries short guides that teach a coding agent to use it, and they always match this version of the app. They are also inside the app as a skill folder, Contents/Resources/skills/filemark-desktop.",
    cli: ["skills list", "skills get"],
    since: "0.1.1",
    words: ["skill", "playbook", "assistant", "automation"],
  },
];

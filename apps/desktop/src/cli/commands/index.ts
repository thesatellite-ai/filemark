import type { CommandSpec, OptionSpec } from "../spec";
import { contentCommands } from "./content";
import { coreCommands } from "./core";
import { editCommands } from "./edit";
import { appCommands, fileCommands } from "./files";
import { findCommands } from "./find";
import { githubCommands } from "./github";
import { groupsCommands } from "./groups";
import { helpCommands } from "./help";
import { imagesCommands } from "./images";
import { linksCommands } from "./links";
import { reviewCommands } from "./review";
import { skillsCommands } from "./skills";
import { uiCommands } from "./ui";

/** --project of a command that takes PROJECT as a word: the parser puts its value in that place. */
export const PROJECT_AS_OPTION: OptionSpec = { value: "PROJECT", summary: "The same as the word PROJECT." };

/** Every command takes --project where it is about one project, so nobody has to know which way each wants it. */
function eitherWay(spec: CommandSpec): CommandSpec {
  if (!spec.args?.some((a) => a.name === "PROJECT") || spec.options?.project) return spec;
  return { ...spec, options: { ...spec.options, project: PROJECT_AS_OPTION } };
}

/** Every command, in the order help lists them. Words must be unique. */
export const allCommands: readonly CommandSpec[] = [...coreCommands, ...githubCommands, ...fileCommands, ...editCommands, ...appCommands, ...groupsCommands, ...contentCommands, ...linksCommands, ...reviewCommands, ...findCommands, ...imagesCommands, ...uiCommands, ...skillsCommands, ...helpCommands].map(eitherWay);

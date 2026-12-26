import type { CommandSpec } from "../spec";
import { contentCommands } from "./content";
import { coreCommands } from "./core";
import { appCommands, fileCommands } from "./files";
import { findCommands } from "./find";
import { groupsCommands } from "./groups";
import { helpCommands } from "./help";
import { linksCommands } from "./links";
import { skillsCommands } from "./skills";

/** Every command, in the order help lists them. Words must be unique. */
export const allCommands: readonly CommandSpec[] = [...coreCommands, ...fileCommands, ...appCommands, ...groupsCommands, ...contentCommands, ...linksCommands, ...findCommands, ...skillsCommands, ...helpCommands];

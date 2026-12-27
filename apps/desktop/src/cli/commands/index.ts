import type { CommandSpec } from "../spec";
import { contentCommands } from "./content";
import { coreCommands } from "./core";
import { editCommands } from "./edit";
import { appCommands, fileCommands } from "./files";
import { findCommands } from "./find";
import { groupsCommands } from "./groups";
import { helpCommands } from "./help";
import { linksCommands } from "./links";
import { skillsCommands } from "./skills";

/** Every command, in the order help lists them. Words must be unique. */
export const allCommands: readonly CommandSpec[] = [...coreCommands, ...fileCommands, ...editCommands, ...appCommands, ...groupsCommands, ...contentCommands, ...linksCommands, ...findCommands, ...skillsCommands, ...helpCommands];

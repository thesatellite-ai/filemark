import { appFeatures } from "./app";
import { contentFeatures } from "./content";
import { coreFeatures } from "./core";
import { diskFeatures } from "./disk";
import { editorFeatures } from "./editor";
import { findFeatures } from "./find";
import { githubFeatures } from "./github";
import { groupsFeatures } from "./groups";
import { linksFeatures } from "./links";
import { reviewFeatures } from "./review";
import { safetyFeatures } from "./safety";
import { skillFeatures } from "./skill";
import { uiFeatures } from "./ui";
import { FEATURE_AREAS, type Feature } from "./types";

export * from "./types";

/** The version whose features "What is new" shows. */
export const NEXT_VERSION = "0.1.3";

/** Every feature, by area in the order of FEATURE_AREAS. */
export const FEATURES: readonly Feature[] = [...appFeatures, ...coreFeatures, ...githubFeatures, ...diskFeatures, ...safetyFeatures, ...editorFeatures, ...groupsFeatures, ...contentFeatures, ...linksFeatures, ...findFeatures, ...reviewFeatures, ...skillFeatures, ...uiFeatures].sort(
  (a, b) => FEATURE_AREAS.indexOf(a.area) - FEATURE_AREAS.indexOf(b.area),
);

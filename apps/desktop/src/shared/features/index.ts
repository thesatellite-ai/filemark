import { appFeatures } from "./app";
import { contentFeatures } from "./content";
import { coreFeatures } from "./core";
import { findFeatures } from "./find";
import { groupsFeatures } from "./groups";
import { linksFeatures } from "./links";
import { skillFeatures } from "./skill";
import { FEATURE_AREAS, type Feature } from "./types";

export * from "./types";

/** The version whose features "What is new" shows. */
export const NEXT_VERSION = "0.1.1";

/** Every feature, by area in the order of FEATURE_AREAS. */
export const FEATURES: readonly Feature[] = [...appFeatures, ...coreFeatures, ...groupsFeatures, ...contentFeatures, ...linksFeatures, ...findFeatures, ...skillFeatures].sort(
  (a, b) => FEATURE_AREAS.indexOf(a.area) - FEATURE_AREAS.indexOf(b.area),
);

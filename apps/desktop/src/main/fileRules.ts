/**
 * Which files Filemark shows and which folders it skips. The lists live in the
 * extension, so both apps always agree. The import pulls in viewer packages
 * only by name: `scripts/build.mjs` replaces them with empty stubs here.
 */
export { isNoiseDir, isRenderable } from "../../../chrome-ext/src/app/fs";

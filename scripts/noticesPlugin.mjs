import { readFileSync } from "node:fs";

export const NOTICES_FILE = "THIRD_PARTY_NOTICES.md";

/** Puts the licence notices of the libraries in a build next to its code, so
 *  every copy of Filemark carries them. */
export function thirdPartyNotices() {
  return {
    name: "third-party-notices",
    apply: /** @type {const} */ ("build"),
    generateBundle() {
      this.emitFile({ type: "asset", fileName: NOTICES_FILE, source: readFileSync(new URL(`../${NOTICES_FILE}`, import.meta.url), "utf8") });
    },
  };
}

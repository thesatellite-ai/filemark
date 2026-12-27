import { pictureExtension } from "@filemark/core";
import { describe, expect, it } from "vitest";
import { IMAGE_ENDINGS } from "../../src/shared/requests/images";

describe("endings of saved images", () => {
  it("has every one the page may give a picture", () => {
    const types = ["png", "jpeg", "gif", "webp", "avif", "bmp", "svg+xml", "x-icon", "vnd.microsoft.icon", "tiff", "apng"].map((t) => pictureExtension("a", `image/${t}`));
    const own = IMAGE_ENDINGS.map((e) => pictureExtension(`a.${e}`, ""));
    for (const ending of [...types, ...own]) if (ending) expect(IMAGE_ENDINGS).toContain(ending);
    expect(types.filter(Boolean).length).toBeGreaterThan(7);
    expect(own).not.toContain(null);
  });
});

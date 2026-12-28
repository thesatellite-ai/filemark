import { describe, expect, it } from "vitest";
import { exportImages } from "../../../../packages/viewer-core/src/images/page";
import { PICTURE_SRC_ATTR } from "../../../../packages/viewer-core/src/images/types";

/** A loaded picture of the given size, as the page would have it. */
function picture(attrs: Record<string, string>, size: number): HTMLImageElement {
  const img = document.createElement("img");
  for (const [name, value] of Object.entries(attrs)) img.setAttribute(name, value);
  Object.defineProperty(img, "complete", { value: true });
  Object.defineProperty(img, "naturalWidth", { value: size });
  Object.defineProperty(img, "naturalHeight", { value: size });
  return img;
}

describe("small pictures in an image export", () => {
  it("saves a tiny picture the document names, lists a tiny unnamed one as skipped, and leaves out emoji", async () => {
    const root = document.createElement("article");
    root.append(
      picture({ src: "blob:page/1", [PICTURE_SRC_ATTR]: "dot.png", alt: "dot" }, 8),
      picture({ src: "blob:page/2", alt: "badge" }, 16),
      picture({ src: "blob:page/3", class: "emoji", alt: "smile" }, 16),
    );
    document.body.append(root);
    const read: string[] = [];
    const result = await exportImages(root, {
      readPicture: async (src) => {
        read.push(src);
        return new Blob([new Uint8Array([1])], { type: "image/png" });
      },
    });
    root.remove();
    expect(result.files.map((f) => f.name)).toEqual(["dot.png"]);
    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0]!.name).toBe("badge");
    expect(result.skipped[0]!.reason).toMatch(/16 × 16 pixels/);
    expect(read).toEqual(["blob:page/1"]);
  });
});

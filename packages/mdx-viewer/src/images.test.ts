import { crc32, fileSlug, nameFromAddress, pictureExtension, pngScale, UniqueNames, zip } from "@filemark/core";
import { describe, expect, it } from "vitest";

const bytes = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text);

describe("names of image files", () => {
  it.each([
    ["Q3 plan: costs", "q3-plan-costs"],
    ["  a / b \\ c  ", "a-b-c"],
    ["../../etc/passwd", "etc-passwd"],
    ["Größe & Übersicht", "größe-übersicht"],
    ["図 1", "図-1"],
    ["CON", "con-image"],
    ["???", ""],
  ])("%s", (title, name) => expect(fileSlug(title)).toBe(name));

  it("cuts a long title", () => expect(fileSlug("word ".repeat(100)).length).toBeLessThanOrEqual(80));

  it("takes the name of a picture from its address", () => {
    expect(nameFromAddress("img/Big%20Map.png?v=2")).toBe("Big Map");
    expect(nameFromAddress("https://example.com/a/photo.jpeg#x")).toBe("photo");
    expect(nameFromAddress("x/..%2F..%2Fsecret.png")).toBe("secret");
    expect(nameFromAddress("data:image/png;base64,AAAA")).toBe("");
  });

  it("gives no name twice, capitals or not", () => {
    const names = new UniqueNames();
    expect([names.take("Map", "png"), names.take("map", "png"), names.take("map-2", "png"), names.take("map", "svg")]).toEqual(["Map.png", "map-2.png", "map-2-2.png", "map.svg"]);
  });
});

describe("the ending of a picture", () => {
  it.each([
    ["a.png", "image/png", "png"],
    ["a.jpeg", "image/jpeg", "jpeg"],
    ["a.png", "image/jpeg", "jpg"],
    ["a.webp", "", "webp"],
    ["badge", "image/svg+xml;charset=utf-8", "svg"],
    ["a.png", "text/html", null],
    ["a.exe", "", null],
  ])("%s as %s", (src, type, ending) => expect(pictureExtension(src, type)).toBe(ending));
});

describe("the size of a PNG", () => {
  it("is at least twice the drawing, more for a small one", () => {
    expect(pngScale(1200, 800)).toBe(2);
    expect(pngScale(500, 300)).toBe(3.2);
    expect(pngScale(100, 100)).toBe(4);
  });
  it("stays within what a canvas holds", () => {
    expect(20000 * pngScale(20000, 500)).toBeLessThanOrEqual(16000);
    const big = pngScale(12000, 12000);
    expect(12000 * 12000 * big * big).toBeLessThanOrEqual(200_000_001);
  });
});

describe("the zip file", () => {
  it("has the known check sum", () => expect(crc32(bytes("123456789"))).toBe(0xcbf43926));

  it("holds every file under its name", async () => {
    const entries = [
      { name: "größe.png", data: bytes("one") },
      { name: "empty.svg", data: bytes("") },
      { name: "b.png", data: bytes("three") },
    ];
    const buffer = await zip(entries, new Date(2026, 0, 2, 3, 4, 6)).arrayBuffer();
    const view = new DataView(buffer);
    // Read as unzip does: the end record, then the central list, then each file.
    const end = buffer.byteLength - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(3);
    let at = view.getUint32(end + 16, true);
    for (const { name, data } of entries) {
      expect(view.getUint32(at, true)).toBe(0x02014b50);
      expect(view.getUint32(at + 16, true)).toBe(crc32(data));
      const nameLength = view.getUint16(at + 28, true);
      expect(new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLength))).toBe(name);
      const file = view.getUint32(at + 42, true);
      expect(view.getUint32(file, true)).toBe(0x04034b50);
      const start = file + 30 + view.getUint16(file + 26, true) + view.getUint16(file + 28, true);
      expect(new Uint8Array(buffer, start, view.getUint32(at + 24, true))).toEqual(data);
      at += 46 + nameLength;
    }
    expect(at).toBe(end);
  });
});

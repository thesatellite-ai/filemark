import type { AssetResolver } from "@filemark/core";

/** What an address calls a file: "my%20map.png?v=2" is "my map.png". A name
 *  that would leave its folder, or that can't be read, is no name. */
function decoded(part: string): string | null {
  if (part === "." || part === "..") return part;
  try {
    const name = decodeURIComponent(part);
    // eslint-disable-next-line no-control-regex
    return /[\0/\\]/.test(name) || name === "." || name === ".." ? null : name;
  } catch {
    return null; // a lone %
  }
}

/** The places an address may mean, the likely one first. Markdown writes
 *  "a b.png" and "é.png" with % signs; a file may also be named "100%25.png",
 *  or have a "?" or "#" in its name. */
function readings(rel: string): string[][] {
  const plain = rel.split(/[?#]/)[0]!.split("/");
  const names = plain.map(decoded);
  const all = [...(names.every((n) => n !== null) ? [names as string[]] : []), plain, rel.split("/")];
  return all.filter((parts, i) => all.findIndex((p) => p.join("/") === parts.join("/")) === i);
}

/**
 * Resolves relative paths inside a markdown file against the directory
 * handle it came from. Used for rendering embedded images referenced with
 * relative paths like `./screenshot.png`.
 *
 * Each blob URL is cached so repeated renders don't create new URLs.
 */
export function createFSAAssetResolver(
  dirHandle: FileSystemDirectoryHandle | null,
  basePath: string
): AssetResolver {
  const cache = new Map<string, string>();

  return {
    async resolve(rel: string): Promise<string | null> {
      if (!dirHandle || !rel) return null;
      if (/^(https?:|data:|blob:|chrome-extension:)/.test(rel)) return rel;

      const key = basePath + "|" + rel;
      if (cache.has(key)) return cache.get(key)!;

      for (const parts of readings(rel)) {
        const file = await fileAt(dirHandle, basePath, parts);
        if (!file) continue;
        const url = URL.createObjectURL(file);
        cache.set(key, url);
        return url;
      }
      return null;
    },
  };
}

/** The file at a path given from the document's own folder. */
async function fileAt(dirHandle: FileSystemDirectoryHandle, basePath: string, parts: string[]): Promise<File | null> {
  const abs = basePath.split("/").filter(Boolean).slice(0, -1);
  for (const part of parts) {
    if (part === "." || part === "") continue;
    if (part === "..") abs.pop();
    else abs.push(part);
  }
  const name = abs.pop();
  if (!name) return null;
  try {
    let cur = dirHandle;
    for (const folder of abs) cur = await cur.getDirectoryHandle(folder);
    return await (await cur.getFileHandle(name)).getFile();
  } catch {
    return null;
  }
}

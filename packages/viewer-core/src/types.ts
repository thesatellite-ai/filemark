import type { ComponentType } from "react";

export interface FileRef {
  id: string;
  name: string;
  ext: string;
  /** Relative path within the owning folder, or the bare filename for drop/intercept. */
  path?: string;
  /** Full absolute URL if the file came from an interceptable source (file:// today). */
  sourceUrl?: string;
}

export interface StorageAdapter {
  get<T = unknown>(key: string): Promise<T | null>;
  set<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface AssetResolver {
  resolve(relativePath: string): Promise<string | null>;
}

/** A host that follows links between files itself. */
export interface FileLinks {
  /** The href a `[[Name]]` link gets. `target` is the text between the
   *  brackets without its `|label`, such as "docs/Guide#Setup". */
  wikilinkHref(target: string): string;
}

export interface ViewerProps {
  content: string;
  file: FileRef;
  storage?: StorageAdapter;
  assets?: AssetResolver;
  onNavigate?: (href: string) => void;
  trust?: "full" | "safe";
  /** Turns on `[[Name]]` links and keeps `file://` links. Left out, both
   *  render as they always did. */
  fileLinks?: FileLinks;
}

export type Renderer = ComponentType<ViewerProps>;

export interface RendererEntry {
  extensions: string[];
  renderer: Renderer;
}

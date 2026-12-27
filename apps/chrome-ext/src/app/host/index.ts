import type { StorageAdapter } from "@filemark/core";
import { chromeHost } from "./chromeHost";
import type { Host } from "./types";

export type { EditorParts, Host, HostCapabilities, HostFileActions, PageParts, PaneSide, ScrollStore, SplitParts, TabBarParts, TabSource, ValueStore } from "./types";

let current: Host = chromeHost;

export function getHost(): Host {
  return current;
}

/** Call once, before the shell renders. */
export function setHost(host: Host): void {
  current = host;
}

/** The host's storage behind one stable object, safe to pass as a prop. */
export const hostStorage: StorageAdapter = {
  get: (key) => current.storage.get(key),
  set: (key, value) => current.storage.set(key, value),
  delete: (key) => current.storage.delete(key),
};

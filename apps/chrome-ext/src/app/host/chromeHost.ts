import type { ThemeSettings } from "@filemark/core";
import { idbStorage } from "../adapters/idbStorage";
import { pickFolder } from "../fs";
import type { Settings } from "../settings";
import { createChromeRevisionStorage } from "../revision/adapters/chromeStorage";
import type { Host, ValueStore } from "./types";

const THEME_KEY = "lib:theme";
const SETTINGS_KEY = "fv:settings";

/**
 * Theme (mode, font, content width) is persisted in `chrome.storage.local`
 * rather than IndexedDB. IDB in a content script is partitioned by the host
 * page's origin (every `file://` doc, every `https://` site, and the
 * chrome-extension app page get a *different* database) and is denied
 * outright on sandboxed pages — so an IDB-backed theme silently fails to
 * survive a reload of an injected viewer. `chrome.storage.local` is
 * extension-global and works in content scripts regardless of page CSP, so
 * the theme set on any page sticks everywhere. Falls back to IDB only when
 * `chrome.storage` is unavailable (e.g. unit tests). See `content/main.tsx`,
 * which seeds store state directly and calls `hydrateTheme()` instead of the
 * full IDB `hydrate()`.
 */
const theme: ValueStore<ThemeSettings> = {
  async get() {
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        const bag = await chrome.storage.local.get(THEME_KEY);
        if (bag[THEME_KEY]) return bag[THEME_KEY] as ThemeSettings;
        // One-time migration: lift a pre-existing IDB theme into storage.local
        // so users who set a theme before this change keep it.
        const legacy = await idbStorage.get<ThemeSettings>(THEME_KEY);
        if (legacy) {
          await chrome.storage.local.set({ [THEME_KEY]: legacy });
          return legacy;
        }
        return null;
      }
    } catch {
      /* fall through to IDB */
    }
    return idbStorage.get<ThemeSettings>(THEME_KEY);
  },
  async set(value) {
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        await chrome.storage.local.set({ [THEME_KEY]: value });
        return;
      }
    } catch {
      /* fall through to IDB */
    }
    await idbStorage.set(THEME_KEY, value);
  },
};

/** Prefers chrome.storage.sync, falls back to IDB. */
const settings: ValueStore<Settings> = {
  async get() {
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.sync) {
        const bag = await chrome.storage.sync.get(SETTINGS_KEY);
        if (bag[SETTINGS_KEY]) return bag[SETTINGS_KEY] as Settings;
      }
    } catch {
      /* fall through */
    }
    return idbStorage.get<Settings>(SETTINGS_KEY);
  },
  async set(value) {
    try {
      if (typeof chrome !== "undefined" && chrome.storage?.sync) {
        await chrome.storage.sync.set({ [SETTINGS_KEY]: value });
      }
    } catch {
      /* ignore */
    }
    await idbStorage.set(SETTINGS_KEY, value);
  },
  // Cross-tab live updates: when the options page changes settings, the
  // viewer tab reflects them without a reload.
  subscribe(listener) {
    if (typeof chrome === "undefined" || !chrome.storage?.onChanged) return;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "sync") return;
      const c = changes[SETTINGS_KEY];
      if (!c) return;
      listener(c.newValue as Settings | null);
    });
  },
};

const revisions = createChromeRevisionStorage();

export const chromeHost: Host = {
  caps: {
    injected: false,
    realPaths: false,
    liveReload: false,
    managedLibrary: false,
    urlSync: true,
    webRecents: true,
    setup: true,
    titleBar: false,
  },

  // The manifest is the single source of truth. Empty in non-extension
  // contexts (localhost dev) so the chip simply doesn't render.
  version() {
    try {
      return (
        (typeof chrome !== "undefined" &&
          chrome.runtime?.getManifest?.().version) ||
        ""
      );
    } catch {
      return "";
    }
  },

  storage: idbStorage,
  theme,
  settings,
  revisions,
  guard: () =>
    typeof chrome !== "undefined" && chrome.storage?.local ? revisions : null,

  // Open in a new tab. `noopener,noreferrer` so the opened page can't reach
  // back via window.opener — works identically in the extension page and in
  // the injected content-script context (a plain https navigation).
  openExternal(url) {
    window.open(url, "_blank", "noopener,noreferrer");
  },

  // In the extension app/options context openOptionsPage is available. In a
  // content script (injected file:// viewer) it is NOT, and the options page
  // isn't web-accessible, so window.open(getURL(...)) is blocked too — ask
  // the service worker to open it instead. Plain localhost dev falls back to
  // a relative URL.
  openSettings() {
    if (typeof chrome !== "undefined" && chrome.runtime?.openOptionsPage) {
      chrome.runtime.openOptionsPage();
    } else if (typeof chrome !== "undefined" && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage({ type: "fv:open-options" });
    } else {
      window.open("../options/index.html", "_blank");
    }
  },

  // Feature-detect File System Access — desktop Chromium / Edge only. Mobile
  // Chrome lacks `showDirectoryPicker`, so we hide the Open Folder button
  // there (drag-drop in DropZone still works on touch).
  canPickFolder: () =>
    typeof window !== "undefined" &&
    typeof (window as unknown as { showDirectoryPicker?: unknown })
      .showDirectoryPicker === "function",
  pickFolder,

  text: {
    openFolder: "Open Folder",
    drop: "Drop to open",
    library: "library",
    formats:
      "Which extensions the viewer intercepts on file:// and accepts on drop. Disabled formats fall back to Chrome's default handling.",
    settingsSubtitle: "Options · syncs across profiles",
  },
};

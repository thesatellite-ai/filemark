import { DEFAULT_THEME, type ThemeSettings } from "@filemark/core";
import { getHost, type ValueStore } from "@/app/host";
import { useLibrary } from "@/app/store";
import { APPEARANCE_KEY, hasOwn, OWN_THEME_KEYS, readOwn, withOwn, type OwnAppearance } from "../../shared/appearance";
import { attempt, bridge } from "./bridge";

/**
 * A project's own text size and widths. The theme the window reads is the
 * shared one with the project's own values on top; a change to one of those
 * values stays in the project, everything else is shared.
 */

/** True while this project keeps something of its own; read with the theme. */
let ownNow = false;
export const keepsOwnAppearance = (): boolean => ownNow;

const readProjectOwn = async (): Promise<OwnAppearance> => readOwn(await bridge.storageGet("project", APPEARANCE_KEY));

function saveOwn(own: OwnAppearance): Promise<void> {
  return hasOwn(own) ? bridge.storageSet("project", APPEARANCE_KEY, own) : bridge.storageDelete("project", APPEARANCE_KEY);
}

export function projectTheme(shared: ValueStore<ThemeSettings>): ValueStore<ThemeSettings> {
  return {
    async get() {
      const [theme, own] = await Promise.all([shared.get(), readProjectOwn()]);
      ownNow = hasOwn(own);
      if (!theme && !ownNow) return null;
      return withOwn({ ...DEFAULT_THEME, ...theme }, own);
    },
    async set(value) {
      const own = await readProjectOwn();
      if (!OWN_THEME_KEYS.some((key) => own[key] !== undefined)) return shared.set(value);
      const before = { ...DEFAULT_THEME, ...(await shared.get()) };
      const toShare = { ...value };
      for (const key of OWN_THEME_KEYS) {
        if (own[key] === undefined) continue;
        own[key] = value[key];
        toShare[key] = before[key];
      }
      await saveOwn(own);
      await shared.set(toShare);
    },
    ...(shared.subscribe && { subscribe: shared.subscribe }),
  };
}


/** From now on, this project keeps the text size and widths it has now. */
export async function keepOwnAppearance(): Promise<void> {
  const { theme } = useLibrary.getState();
  const own: OwnAppearance = await readProjectOwn();
  for (const key of OWN_THEME_KEYS) own[key] = theme[key];
  await attempt(saveOwn(own));
  ownNow = true;
}

/** Back to the shared text size and widths. */
export async function useSharedAppearance(): Promise<void> {
  await attempt(saveOwn({}));
  ownNow = false;
  // The shared theme may never have been saved: then it is the default.
  useLibrary.setState({ theme: { ...DEFAULT_THEME, ...(await getHost().theme.get()) } });
}

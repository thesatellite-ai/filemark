import type { FileAddress } from "./contract";
import { APP_FOLDER } from "./pages";

/**
 * settings.jsonc lives in Filemark's data folder, in no project. A window
 * names it by this address, in the folder of tabs that are not project files
 * (shared/pages.ts), and main resolves it for this one file only: read, edit and save,
 * never make, rename, move or delete.
 */
export const SETTINGS_FILE_ADDRESS: FileAddress = { folderId: APP_FOLDER, relPath: "settings.jsonc" };

export const isSettingsFile = (address: FileAddress | null | undefined): boolean =>
  address?.folderId === SETTINGS_FILE_ADDRESS.folderId && address.relPath === SETTINGS_FILE_ADDRESS.relPath;

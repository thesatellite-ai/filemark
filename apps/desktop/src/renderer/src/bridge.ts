import type { DesktopBridge } from "../../shared/contract";
import { useWindow } from "./windowState";

declare global {
  interface Window {
    filemarkDesktop: DesktopBridge;
  }
}

export const bridge = window.filemarkDesktop;

/** Runs a bridge call and shows its error to the user. */
export async function attempt<T>(work: Promise<T>): Promise<T | undefined> {
  try {
    return await work;
  } catch (err) {
    useWindow.getState().notify(err instanceof Error ? err.message : String(err));
    return undefined;
  }
}

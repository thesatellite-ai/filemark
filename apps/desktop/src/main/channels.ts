/** IPC channel names shared by the preload script and the main process. */
export const CALL_PREFIX = "filemark:";
export const EVENT_CHANNEL = "filemark:event";
/** The window has a listener and may receive events. */
export const LISTENING_CHANNEL = "filemark:listening";
/** The window answers a `request` event. */
export const ANSWER_CHANNEL = "filemark:answer";
/** Headless mode only: the page asks this instead of opening alert, confirm,
 *  prompt or print. */
export const PAGE_DIALOG_CHANNEL = "filemark:page-dialog";
/** Given to a hidden app's pages, so the preload knows to replace their dialogs. */
export const HEADLESS_ARG = "--filemark-headless";

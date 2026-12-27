/**
 * How long a deleted file may take to come back before its tabs close. Many
 * programs save by deleting the file and writing it again, or by writing a new
 * file over it, and git checkout does the same: a file that is back by then
 * keeps its tabs. The window and the main process wait the same time.
 */
export const CLOSE_DELETED_AFTER_MS = 1500;

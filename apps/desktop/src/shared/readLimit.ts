/**
 * Larger files are not read by find, search, the task panel, `tasks` and
 * `check`. Measured on a busy Linux server with 10 MB Markdown files: a plain
 * or regular-expression search of one file under 0.1 s, its check about
 * 0.8 s, and its tasks 0.35 s (2.4 s for a file that is nothing but 150,000
 * tasks). 20 MB doubles each, so 16 MB keeps the slowest near 4 s, the time
 * one file may take in a search before it is called stuck.
 */
export const MAX_READ_BYTES = 16 * 1024 * 1024;

/** The limit as people read it: "16 MB". */
export const MAX_READ_TEXT = `${MAX_READ_BYTES / 1024 / 1024} MB`;

import type { CliRequest } from "../shared/contract";

export interface ArgSpec {
  /** As shown in the usage line: "FILE", "PROJECT". */
  name: string;
  summary: string;
  optional?: true;
  /** Takes all remaining words. Only for the last argument. */
  many?: true;
}

export interface OptionSpec {
  summary: string;
  /** Name of its value in the help ("N", "TEXT"). Left out = on/off option. */
  value?: string;
  /** Can be given more than once. */
  many?: true;
}

/** What was typed after the command's words. `many` options are arrays. */
export interface Typed {
  args: string[];
  options: Record<string, string | boolean | string[] | undefined>;
}

/**
 * Everything about one command. The parser, `--help`, `help --json`, the app's
 * Help page and the skill's command reference are all made from it.
 */
export interface CommandSpec {
  /** The words, "status" or "group add". */
  name: string;
  /** One line, no full stop. */
  summary: string;
  args?: ArgSpec[];
  options?: Record<string, OptionSpec>;
  /** More help, one line each. */
  details?: string[];
  /** What comes back, and the fields of `data` with --json. */
  output: string;
  /** What can go wrong, one line each. */
  errors?: string[];
  /** At least two. */
  examples: string[];
  /** Work for the app. Throws a UsageError when the words make no sense. */
  request?(typed: Typed): CliRequest;
  /** Answered by the command line itself, without the app; undefined asks the app. */
  local?(typed: Typed): unknown;
  /** Set when the command must not start the app: the answer when it is not running. */
  notRunning?(): unknown;
  /** The answer as text. */
  render(data: never): string;
}

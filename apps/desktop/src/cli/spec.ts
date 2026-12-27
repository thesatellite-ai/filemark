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
 * What a command needs from the app, which decides whether it may start it:
 * - reads: answered from the files on disk when Filemark is closed; never starts it.
 * - window: needs a live window; fails with not_running when Filemark is closed.
 * - starts: shows or opens something, or changes stored data; starts Filemark when closed.
 */
export type Runs = "reads" | "window" | "starts";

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
  /** What it needs from the app: see Runs. */
  runs: Runs;
  /** Started for this command, Filemark shows no window and ends again by itself. */
  withoutWindows?: true;
  /** Options that make a reading command show or change something, so it starts Filemark. */
  startsWith?: string[];
  /** Options that make a window command only read, so it answers with Filemark closed. */
  readsWith?: string[];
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
  /** The command takes text on standard input: it goes into the request here,
   *  after parsing, so help and parsing never wait for input. */
  input?(request: CliRequest, text: string): CliRequest;
  /** For a command that can take minutes: said on standard error before it starts. */
  waiting?(request: CliRequest): string | undefined;
  /** Set when the command must not start the app: the answer when it is not running. */
  notRunning?(): unknown;
  /** Set when the answer itself can mean "no": 1 when it does, like a failed check in a script. Left out: 0. */
  exitCode?(data: never): number;
  /** The answer as text. */
  render(data: never): string;
}

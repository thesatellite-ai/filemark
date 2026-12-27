import { CommandFailed } from "../src/cli/args";
import { parseCommandLine, UsageError } from "../src/cli/parse";

// The commands a text tells its reader to type, for the tests of the guides.

/** Shell words, with quotes taken off. Stops at a pipe or the next command. */
export function shellWords(line: string): string[] {
  const words: string[] = [];
  for (const [, double, single, plain] of line.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)) {
    if (plain !== undefined && ["|", "&&", "||", ";", ">", "2>&1"].includes(plain)) break;
    words.push(double !== undefined ? double.replace(/\\(.)/g, "$1") : (single ?? plain!));
  }
  return words;
}

/** Every `filemark …` the text tells a reader to type: code block lines and code spans. */
export function commandLines(markdown: string): string[] {
  const lines: string[] = [];
  for (const [, body] of markdown.matchAll(/```(?:bash|sh)?\n([^]*?)```/g)) {
    lines.push(...body!.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("filemark ")));
  }
  const prose = markdown.replace(/```[^]*?```/g, "");
  for (const [, span] of prose.matchAll(/`(filemark [^`]+)`/g)) lines.push(span!);
  return lines;
}

/** Why the line does not fit a real command, or null when it does. */
export function problemWith(line: string): string | null {
  const words = shellWords(line).slice(1);
  try {
    const parsed = parseCommandLine(words);
    // Text answers are help, the version, or a command group's list.
    const asksHelp = words.includes("help") || words.includes("--help") || words.includes("-h");
    return parsed.kind === "text" && !asksHelp ? "not a command" : null;
  } catch (err) {
    if (err instanceof UsageError || err instanceof CommandFailed) return err.message;
    throw err;
  }
}

// First: a test build stops here unless it has a test home.
import "./testGuard";
import type { CliResponse } from "../shared/contract";
import { send } from "./connection";
import { usageOf } from "./help";
import { CommandFailed } from "./args";
import { parseCommandLine, specOf, UsageError } from "./parse";

/** Waits for the text to leave, so a long answer into a pipe is not cut off. */
const print = (stream: NodeJS.WriteStream, text: string): Promise<void> =>
  new Promise((done) => stream.write(`${text}\n`, () => done()));

/** The answer as text: the command's own words, or JSON for `help --json`. */
function render(command: string, data: unknown): string {
  const spec = specOf(command);
  return spec ? spec.render(data as never) : JSON.stringify(data, null, 2);
}

async function main(argv: string[]): Promise<number> {
  const json = argv.includes("--json");
  const failWith = async (code: string, message: string, exit: number): Promise<number> => {
    if (json) await print(process.stdout, JSON.stringify({ ok: false, error: { code, message } }));
    else await print(process.stderr, message);
    return exit;
  };
  try {
    const parsed = parseCommandLine(argv);
    if (parsed.kind === "text") {
      await print(process.stdout, parsed.text);
      return 0;
    }
    if (parsed.kind === "data") {
      const data: unknown = await parsed.data;
      await print(process.stdout, json || parsed.command === "help" ? JSON.stringify({ ok: true, data }) : render(parsed.command, data));
      return 0;
    }
    const { command, request } = parsed;
    // Asking whether the app runs, or quitting it, must not start it.
    const notRunning = specOf(command)?.notRunning;
    const response: CliResponse = (await send(request, !notRunning)) ?? { ok: true, data: notRunning?.() };
    if (response.notes && !json) await print(process.stderr, response.notes.map((n) => `Note: ${n}`).join("\n"));
    if (!response.ok) return failWith(response.error.code, response.error.message, 1);
    await print(process.stdout, json ? JSON.stringify(response) : render(command, response.data));
    return 0;
  } catch (err) {
    if (err instanceof UsageError) {
      const spec = specOf(err.command);
      const more = spec ? `Usage: ${usageOf(spec)}\nMore: filemark ${spec.name} --help` : "See: filemark --help";
      return failWith("invalid", `${err.message}\n${more}`, 2);
    }
    if (err instanceof CommandFailed) return failWith(err.code, err.message, 1);
    return failWith("internal", err instanceof Error ? err.message : String(err), 1);
  }
}

// `filemark files | head` closes the pipe early; that is not an error.
process.stdout.on("error", (err: NodeJS.ErrnoException) => process.exit(err.code === "EPIPE" ? 0 : 1));

void main(process.argv.slice(2)).then((code) => process.exit(code));

// First: a test build stops here unless it has a test home.
import "./testGuard";
import type { CliResponse } from "../shared/contract";
import { AppUnavailable, appFiles, send } from "./connection";
import { answerOffline } from "./offline";
import { usageOf } from "./help";
import { CommandFailed, cwd } from "./args";
import { parseCommandLine, specOf, UsageError } from "./parse";

/** Waits for the text to leave, so a long answer into a pipe is not cut off. */
const print = (stream: NodeJS.WriteStream, text: string): Promise<void> =>
  new Promise((done) => stream.write(`${text}\n`, () => done()));

/** The answer as text: the command's own words, or JSON for `help --json`. */
function render(command: string, data: unknown): string {
  const spec = specOf(command);
  return spec ? spec.render(data as never) : JSON.stringify(data, null, 2);
}

/** Standard input, all of it; a terminal is no input. */
async function readInput(command: string): Promise<string> {
  if (process.stdin.isTTY) {
    const err = new UsageError(`Send the text on standard input: echo hello | filemark ${command} notes/today.md`);
    err.command = command;
    throw err;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  return Buffer.concat(chunks).toString("utf8");
}

/** For a command that needs a live window while Filemark is closed. */
const notRunningError = (command: string): CliResponse => ({
  ok: false,
  error: { code: "not_running", message: `Filemark is not running, and filemark ${command} needs its window. Start it with: filemark app start` },
});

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
    const { command, runs } = parsed;
    const input = specOf(command)?.input;
    const request = { ...(input ? input(parsed.request, await readInput(command)) : parsed.request), typedIn: cwd() };
    const waiting = json ? undefined : specOf(command)?.waiting?.(request);
    if (waiting) await print(process.stderr, waiting);
    // Only a command that shows or changes something starts the app; one that
    // reads is answered from disk, and one that needs a window says so.
    const notRunning = specOf(command)?.notRunning;
    const response: CliResponse =
      (await send(request, runs === "starts", !specOf(command)?.withoutWindows)) ??
      (notRunning ? { ok: true, data: notRunning() } : runs === "reads" ? await answerOffline(request, appFiles.path) : notRunningError(command));
    if (response.notes && !json) await print(process.stderr, response.notes.map((n) => `Note: ${n}`).join("\n"));
    if (!response.ok) return failWith(response.error.code, response.error.message, 1);
    await print(process.stdout, json ? JSON.stringify(response) : render(command, response.data));
    return specOf(command)?.exitCode?.(response.data as never) ?? 0;
  } catch (err) {
    if (err instanceof UsageError) {
      const spec = specOf(err.command);
      const more = spec ? `Usage: ${usageOf(spec)}\nMore: filemark ${spec.name} --help` : "See: filemark --help";
      return failWith("usage", `${err.message}\n${more}`, 2);
    }
    if (err instanceof CommandFailed) return failWith(err.code, err.message, 1);
    if (err instanceof AppUnavailable) return failWith(err.code, err.message, 1);
    return failWith("internal", err instanceof Error ? err.message : String(err), 1);
  }
}

// `filemark files | head` closes the pipe early; that is not an error.
process.stdout.on("error", (err: NodeJS.ErrnoException) => process.exit(err.code === "EPIPE" ? 0 : 1));

void main(process.argv.slice(2)).then((code) => process.exit(code));

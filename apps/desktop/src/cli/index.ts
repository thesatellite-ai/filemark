import type { CliResponse } from "../shared/contract";
import { send } from "./connection";
import { HELP } from "./help";
import { parseCommandLine, UsageError } from "./parse";
import { render } from "./render";

/** Waits for the text to leave, so a long answer into a pipe is not cut off. */
const print = (stream: NodeJS.WriteStream, text: string): Promise<void> =>
  new Promise((done) => stream.write(`${text}\n`, () => done()));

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
    const { command, request } = parsed;
    // Asking whether the app runs must not start it.
    const response: CliResponse = (await send(request, command !== "status")) ?? { ok: true, data: { running: false } };
    if (!response.ok) return failWith(response.error.code, response.error.message, 1);
    await print(process.stdout, json ? JSON.stringify(response) : render(command, response.data));
    return 0;
  } catch (err) {
    if (err instanceof UsageError) {
      const help = HELP[err.command];
      const more = help ? `Usage: ${help.usage}\nMore: filemark ${err.command} --help` : "See: filemark --help";
      return failWith("invalid", `${err.message}\n${more}`, 2);
    }
    return failWith("internal", err instanceof Error ? err.message : String(err), 1);
  }
}

// `filemark files | head` closes the pipe early; that is not an error.
process.stdout.on("error", (err: NodeJS.ErrnoException) => process.exit(err.code === "EPIPE" ? 0 : 1));

void main(process.argv.slice(2)).then((code) => process.exit(code));

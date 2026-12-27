import { chmodSync, rmSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import type { CliCall, CliResponse } from "../shared/contract";
import type { Commands } from "./commands";
import { notesOf, UserError } from "./errors";
import { log } from "./log";
import { withNamedPaths } from "./namedPaths";
import { stateNotes } from "./stateFile";

const MAX_REQUEST_BYTES = 1024 * 1024;

/** Answers the `filemark` command: one JSON request per line, one JSON answer.
 *  `before` sees each request first. */
export function startCliServer(socketPath: string, commands: Commands, before: (request: CliCall) => void = () => {}): Promise<Server> {
  // Only one copy of the app runs per state folder, so a socket that is
  // already here was left behind by a crash.
  rmSync(socketPath, { force: true });
  const server = createServer((socket) => serve(socket, commands, before));
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    const oldMask = process.umask(0o177);
    server.listen(socketPath, () => {
      chmodSync(socketPath, 0o600);
      server.off("error", reject);
      server.on("error", (err) => log("error", "Command socket failed", err));
      resolve(server);
    });
    process.umask(oldMask);
  });
}

/** Commands still waiting for their answer: a quit answers them itself. */
const waiting = new Set<Socket>();

/**
 * At quit: every command still waiting (review wait, a slow window) hears
 * app_closed, a normal end, instead of a cut connection that reads as a fault.
 */
export function answerWaitingAtQuit(): void {
  const answer: CliResponse = { ok: false, error: { code: "app_closed", message: "Filemark was quit before it answered." } };
  for (const socket of waiting) if (!socket.destroyed) socket.end(`${JSON.stringify(answer)}\n`);
  waiting.clear();
}

function serve(socket: Socket, commands: Commands, before: (request: CliCall) => void): void {
  let buffer = "";
  let work = Promise.resolve();
  let open = 0;
  socket.on("close", () => waiting.delete(socket));
  // The command was stopped (Ctrl+C), or has its answer and left.
  const gone = new AbortController();
  socket.on("close", () => gone.abort());
  socket.setEncoding("utf8");
  socket.on("error", () => socket.destroy());
  socket.on("data", (chunk: string) => {
    buffer += chunk;
    let end: number;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (line.trim()) {
        open++;
        waiting.add(socket);
        work = work.then(async () => {
          const answer = await respond(line, commands, gone.signal, before);
          if (--open === 0) waiting.delete(socket);
          if (!socket.destroyed && !socket.writableEnded) socket.write(`${JSON.stringify(answer)}\n`);
        });
      }
    }
    if (buffer.length > MAX_REQUEST_BYTES) socket.destroy();
  });
}

/** How many of the state notes the command has printed already. */
let notesShown = 0;

/** Each note about the state files goes out once, with the next answer. */
async function respond(line: string, commands: Commands, signal: AbortSignal, before: (request: CliCall) => void): Promise<CliResponse> {
  const answer = await answerOf(line, commands, signal, before);
  const notes = stateNotes.slice(notesShown);
  notesShown = stateNotes.length;
  return notes.length ? { ...answer, notes: [...(answer.notes ?? []), ...notes] } : answer;
}

async function answerOf(line: string, commands: Commands, signal: AbortSignal, before: (request: CliCall) => void): Promise<CliResponse> {
  let request: CliCall;
  try {
    request = JSON.parse(line) as CliCall;
  } catch {
    return { ok: false, error: { code: "invalid", message: "The request is not valid JSON." } };
  }
  before(request);
  return answerRequest(request, commands, signal);
}

/** The answer to one request, as the app and the command with the app closed give it. */
export async function answerRequest({ typedIn, ...request }: CliCall, commands: Commands, signal?: AbortSignal): Promise<CliResponse> {
  try {
    const data = await commands.run(typedIn === undefined ? request : withNamedPaths(commands, request, typedIn), signal);
    const notes = notesOf(data);
    return notes.length ? { ok: true, data, notes } : { ok: true, data };
  } catch (err) {
    if (err instanceof UserError) return { ok: false, error: { code: err.code, message: err.message } };
    log("error", "Command failed", err);
    return { ok: false, error: { code: "internal", message: err instanceof Error ? err.message : String(err) } };
  }
}

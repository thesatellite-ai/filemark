import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { connect, type Socket } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import type { CliCall, CliResponse } from "../shared/contract";
import { BACKGROUND_FLAG, HEADLESS_ENV, LOG_NAME, NO_WINDOWS_FLAG, SOCKET_NAME, stateHome } from "../shared/paths";

const START_TIMEOUT_MS = 30_000;
const START_CHECK_MS = 50;

export class AppUnavailable extends Error {
  constructor(
    message: string,
    /** app_closed: Filemark was quit while the command waited; internal: it stopped some other way. */
    readonly code: "app_closed" | "internal" = "internal",
  ) {
    super(message);
  }
}

const home = resolve(stateHome(process.env, homedir()));
/** The data folder and log of the app this command talks to, known without asking it. */
export const appFiles = { path: home, log: join(home, LOG_NAME) };
const socketPath = join(home, SOCKET_NAME);

function tryConnect(): Promise<Socket | null> {
  return new Promise((done) => {
    const socket = connect(socketPath);
    socket.once("connect", () => done(socket));
    socket.once("error", () => done(null));
  });
}

async function startApp(windows: boolean): Promise<Socket> {
  // …/Filemark.app/Contents/MacOS/Filemark -> …/Filemark.app
  const bundle = resolve(process.execPath, "../../..");
  if (!bundle.endsWith(".app") || !existsSync(join(bundle, "Contents/Resources/cli.cjs"))) {
    throw new AppUnavailable("Filemark is not running, and this command is not part of an installed app that it could start.");
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = ["-n", "-g"];
  if (process.env.FILEMARK_HOME) args.push("--env", `FILEMARK_HOME=${home}`);
  if (process.env[HEADLESS_ENV]) args.push("--env", `${HEADLESS_ENV}=${process.env[HEADLESS_ENV]}`);
  await promisify(execFile)("/usr/bin/open", [...args, bundle, "--args", BACKGROUND_FLAG, ...(windows ? [] : [NO_WINDOWS_FLAG])], { env });
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const socket = await tryConnect();
    if (socket) return socket;
    await new Promise((r) => setTimeout(r, START_CHECK_MS));
  }
  throw new AppUnavailable(`Filemark did not start in time. Its log: ${join(home, LOG_NAME)}`);
}

/** Null when the app is not running and `start` is false. `windows` false: when
 *  it has to start, it shows none and ends again by itself. */
export async function send(request: CliCall, start: boolean, windows = true): Promise<CliResponse | null> {
  const socket = (await tryConnect()) ?? (start ? await startApp(windows) : null);
  if (!socket) return null;
  return new Promise((done, fail) => {
    let answer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk: string) => {
      answer += chunk;
      const end = answer.indexOf("\n");
      if (end < 0) return;
      socket.destroy();
      done(JSON.parse(answer.slice(0, end)) as CliResponse);
    });
    socket.on("error", (err) => fail(new AppUnavailable(`Lost the connection to Filemark: ${err.message}`)));
    // A quit takes its socket away; a crash leaves it behind.
    socket.on("close", () =>
      fail(existsSync(socketPath) ? new AppUnavailable("Filemark stopped before it answered.") : new AppUnavailable("Filemark was quit before it answered.", "app_closed")),
    );
    socket.write(`${JSON.stringify({ ...request, wakes: start && windows } satisfies CliCall)}\n`);
  });
}

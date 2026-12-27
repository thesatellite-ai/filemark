import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

/**
 * A stand-in for GitHub: real repositories behind git's own http server, with
 * logins, a gh command with several accounts and an ssh command. Everything is
 * in one scratch folder, and every program's arguments are written down.
 */

const REAL_GIT = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
const EXEC_PATH = execFileSync(REAL_GIT, ["--exec-path"], { encoding: "utf8" }).trim();

/** Made up, and in the shape of a real one so the checks for leaks look for the right thing. */
export const tokenOf = (account: string): string => `ghp_madeup${account.replace(/\W/g, "")}0000000000000000`;

export type Files = Record<string, string | null>;

export class FakeGithub {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), "filemark-github-")));
  readonly bin = join(this.root, "bin");
  readonly home = join(this.root, "user");
  private readonly repos = join(this.root, "repos");
  private readonly argsLog = join(this.root, "args.log");
  /** Repository -> the accounts that may read it. Not here: public. */
  readonly private_ = new Map<string, string[]>();
  /** Called for each request; false refuses with 503. A promise holds the answer back. */
  onRequest: (path: string) => boolean | Promise<boolean> = () => true;
  requests: string[] = [];
  private server!: Server;
  private port = 0;

  constructor() {
    for (const dir of [this.bin, this.home, this.repos]) mkdirSync(dir, { recursive: true });
    this.script("git", `printf '%s\\n' "git $*" >> '${this.argsLog}'\nexec '${REAL_GIT}' "$@"`);
    for (const tool of ["sh", "cat", "sed"]) symlinkSync(execFileSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).trim(), join(this.bin, tool));
    this.signIn([]);
    // "ssh -G -- NAME" prints settings; "ssh … HOST COMMAND" runs git's command on the repositories.
    this.script(
      "ssh",
      `printf '%s\\n' "ssh $*" >> '${this.argsLog}'
if [ "$1" = -G ]; then case "$3" in work-alias) echo "hostname github.com";; other-alias) echo "hostname files.example.org";; *) echo "hostname $3";; esac; exit 0; fi
if [ ! -f '${this.root}/ssh-works' ]; then echo "git@github.com: Permission denied (publickey)." >&2; exit 255; fi
for last; do :; done
cd '${this.repos}' && export PATH="${dirname(REAL_GIT)}:$PATH" && eval "$last"`,
    );
  }

  private script(name: string, body: string): void {
    writeFileSync(join(this.bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(this.bin, name), 0o755);
  }

  allowSsh = (): void => writeFileSync(join(this.root, "ssh-works"), "");

  /** What gh is signed in with; the first is the active one. */
  signIn(accounts: { name: string; bad?: boolean }[]): void {
    const hosts = { "github.com": accounts.map((a, i) => ({ state: a.bad ? "error" : "success", active: i === 0, host: "github.com", login: a.name, tokenSource: "keyring" })) };
    writeFileSync(join(this.root, "gh.json"), JSON.stringify({ hosts: accounts.length ? hosts : {} }));
    const cases = accounts.filter((a) => !a.bad).map((a) => `${a.name}) echo '${tokenOf(a.name)}';;`);
    this.script(
      "gh",
      `printf '%s\\n' "gh $*" >> '${this.argsLog}'
if [ "$2" = status ]; then cat '${this.root}/gh.json'; exit 0; fi
if [ "$2" = token ]; then case "$6" in ${cases.join(" ")} *) echo "no oauth token found" >&2; exit 1;; esac; exit 0; fi
exit 1`,
    );
  }

  removeGh = (): void => rmSync(join(this.bin, "gh"));

  /** A login in the user's own git settings. */
  gitLogin(account: string): void {
    writeFileSync(join(this.root, "helper.sh"), `#!/bin/sh\n[ "$1" = get ] && printf 'username=me\\npassword=%s\\n' '${tokenOf(account)}'\nprintf '%s\\n' "helper $1" >> '${this.argsLog}'\n`);
    chmodSync(join(this.root, "helper.sh"), 0o755);
    writeFileSync(join(this.home, ".gitconfig"), `[credential]\n\thelper = "${join(this.root, "helper.sh")}"\n`);
  }

  get args(): string {
    return existsSync(this.argsLog) ? readFileSync(this.argsLog, "utf8") : "";
  }

  get options() {
    return {
      tools: { dirs: [this.bin] },
      env: { HOME: this.home, PATH: this.bin, GIT_TRACE: join(this.root, "trace.log"), GH_TOKEN: "ghp_mustnotbeused00000000000" } as NodeJS.ProcessEnv,
      base: () => `http://127.0.0.1:${this.port}`,
    };
  }

  // ── Repositories ──────────────────────────────────────────────────────

  private git(cwd: string, ...args: string[]): string {
    const env = { PATH: process.env.PATH, HOME: this.home, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "Ada", GIT_COMMITTER_EMAIL: "ada@example.com" };
    return execFileSync(REAL_GIT, args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  }

  private work = (name: string): string => join(this.root, "work", name);

  repo(name: string, files: Files, o: { for?: string[] } = {}): void {
    const work = this.work(name);
    const bare = join(this.repos, `${name}.git`);
    mkdirSync(work, { recursive: true });
    mkdirSync(dirname(bare), { recursive: true });
    this.git(work, "init", "-q", "-b", "main");
    this.git(this.root, "init", "-q", "--bare", "-b", "main", bare);
    for (const [key, value] of [["uploadpack.allowFilter", "true"], ["uploadpack.allowAnySHA1InWant", "true"], ["http.uploadpack", "true"]]) this.git(bare, "config", key!, value!);
    this.git(work, "remote", "add", "origin", bare);
    if (o.for) this.private_.set(name, o.for);
    if (Object.keys(files).length) this.commit(name, files);
  }

  /** null deletes a file; "-> x" makes a symbolic link to x. Gives the commit. */
  commit(name: string, files: Files, branch = "main"): string {
    const work = this.work(name);
    if (this.git(work, "branch", "--show-current") !== branch) this.git(work, "checkout", "-q", "-B", branch);
    for (const [rel, text] of Object.entries(files)) {
      const path = join(work, rel);
      rmSync(path, { force: true });
      if (text === null) continue;
      mkdirSync(dirname(path), { recursive: true });
      if (text.startsWith("-> ")) symlinkSync(text.slice(3), path);
      else writeFileSync(path, text);
    }
    this.git(work, "add", "-A", "-f");
    this.git(work, "commit", "-q", "--allow-empty", "-m", "change");
    this.git(work, "push", "-q", "--force", "origin", `HEAD:refs/heads/${branch}`);
    return this.git(work, "rev-parse", "HEAD");
  }

  tag(name: string, tag: string): void {
    this.git(this.work(name), "tag", "-a", tag, "-m", tag);
    this.git(this.work(name), "push", "-q", "origin", tag);
  }

  /** Puts entries straight into a tree, for what no disk or git command would make. */
  rawCommit(name: string, entries: { mode: string; path: string; text?: string; sha?: string }[]): void {
    const work = this.work(name);
    const lines = entries.map((e) => {
      const sha = e.sha ?? execFileSync(REAL_GIT, ["hash-object", "-w", "--stdin"], { cwd: work, input: e.text ?? "", encoding: "utf8" }).trim();
      return `${e.mode} ${sha}\t${e.path}`;
    });
    execFileSync(REAL_GIT, ["update-index", "--index-info"], { cwd: work, input: `${lines.join("\n")}\n` });
    this.git(work, "commit", "-q", "-m", "raw");
    this.git(work, "push", "-q", "--force", "origin", "HEAD:refs/heads/main");
  }

  dropBranch = (name: string, branch: string): void => void this.git(join(this.repos, `${name}.git`), "update-ref", "-d", `refs/heads/${branch}`);

  // ── Server ────────────────────────────────────────────────────────────

  async listen(): Promise<this> {
    this.server = createServer((req, res) => void this.serve(req, res));
    await new Promise<void>((done) => this.server.listen(this.port, "127.0.0.1", done));
    this.port = (this.server.address() as AddressInfo).port;
    return this;
  }

  /** Offline: nothing answers any more. `listen` brings it back. */
  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((done) => this.server.close(done));
  }

  private async serve(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url!, "http://x");
    this.requests.push(url.pathname);
    const refuse = (status: number, text: string, headers = {}): void => void res.writeHead(status, headers).end(text);
    if (!(await this.onRequest(url.pathname))) return refuse(503, "busy");
    // GitHub does not care about capitals.
    url.pathname = url.pathname.replace(/^\/[^/]+\/[^/]+/, (repo) => repo.toLowerCase());
    const name = /^\/([^/]+\/[^/]+?)(?:\.git)?\//.exec(url.pathname)?.[1] ?? "";
    const login = /^Basic (.+)$/.exec(req.headers.authorization ?? "")?.[1];
    const password = login && Buffer.from(login, "base64").toString().split(":")[1];
    const known = this.private_.get(name);
    const exists = existsSync(join(this.repos, `${name}.git`));
    // As GitHub does it: without a login it asks for one, with one it says "not found".
    if ((known || !exists) && !password) return refuse(401, "", { "WWW-Authenticate": 'Basic realm="GitHub"' });
    if (!exists || (known && !known.some((a) => tokenOf(a) === password))) return refuse(404, "Repository not found.");
    const env = {
      PATH: process.env.PATH,
      GIT_PROJECT_ROOT: this.repos,
      GIT_HTTP_EXPORT_ALL: "1",
      PATH_INFO: url.pathname,
      QUERY_STRING: url.search.slice(1),
      REQUEST_METHOD: req.method,
      CONTENT_TYPE: req.headers["content-type"] ?? "",
      HTTP_CONTENT_ENCODING: req.headers["content-encoding"] ?? "",
      GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""),
      REMOTE_ADDR: "127.0.0.1",
    };
    const child = spawn(join(EXEC_PATH, "git-http-backend"), { env: env as NodeJS.ProcessEnv });
    req.pipe(child.stdin);
    child.stdin.on("error", () => {});
    const out: Buffer[] = [];
    child.stdout.on("data", (d: Buffer) => out.push(d));
    child.on("close", () => {
      const all = Buffer.concat(out);
      const end = all.indexOf("\r\n\r\n");
      const headers = Object.fromEntries(all.subarray(0, end).toString().split("\r\n").map((l) => l.split(/:\s*/, 2) as [string, string]));
      const status = Number((headers.Status ?? "200").split(" ")[0]);
      delete headers.Status;
      res.writeHead(status, headers).end(all.subarray(end + 4));
    });
  }

  /** Every file below a folder that has the text in it, and the arguments of every program. */
  leaks(text: string, dir: string): string[] {
    const found = this.args.includes(text) ? ["arguments"] : [];
    const visit = (at: string): void => {
      for (const name of readdirSync(at)) {
        const path = join(at, name);
        const s = statSync(path, { throwIfNoEntry: false });
        if (s?.isDirectory()) visit(path);
        else if (s?.isFile() && readFileSync(path).includes(text)) found.push(path);
      }
    };
    visit(dir);
    return found;
  }
}

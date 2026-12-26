import { protocol } from "electron";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";

const SCHEME = "filemark";
export const APP_URL = `${SCHEME}://app/index.html`;
/** Shown when the window's own page can't be loaded. Built in, so it does not
 *  depend on the files that may be missing. */
export const PROBLEM_URL = `${SCHEME}://app/problem`;

const PROBLEM_PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Filemark</title><style>
:root { color-scheme: light dark; }
body { margin: 0; height: 100vh; display: grid; place-content: center; justify-items: center; gap: 12px; font: 13px system-ui; text-align: center; }
header { position: fixed; inset: 0 0 auto; height: 44px; -webkit-app-region: drag; }
h1 { font-size: 15px; margin: 0; } p { margin: 0; opacity: 0.7; max-width: 380px; }
a { border: 1px solid; border-radius: 6px; padding: 5px 12px; color: inherit; text-decoration: none; }
</style></head><body><header></header><h1>Filemark could not show this window</h1>
<p>Your files and saved tabs are safe. If trying again does not help, quit Filemark and install it again.</p>
<a href="${APP_URL}">Try again</a></body></html>`;

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};

// A document can hold raw HTML, so scripts may only come from the app itself.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline' https:",
  "img-src * data: blob:",
  "media-src * data: blob:",
  "font-src 'self' data: https:",
  "connect-src 'self' data: blob: https: http:",
  "frame-src https: blob: data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

/** Must run before the app is ready. */
export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
  ]);
}

/** Serves the built pages. An own scheme instead of file:// means a document
 *  can't pull in other files from the disk. */
export function serveRenderer(): void {
  const root = join(__dirname, "../renderer");
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    if (request.url === PROBLEM_URL) {
      return new Response(PROBLEM_PAGE, { headers: { "content-type": TYPES[".html"]!, "content-security-policy": CSP } });
    }
    const path = normalize(join(root, decodeURIComponent(url.pathname)));
    if (url.host !== "app" || !path.startsWith(root + sep)) return new Response("Not found", { status: 404 });
    try {
      const body = await readFile(path);
      return new Response(new Uint8Array(body), {
        headers: { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "content-security-policy": CSP },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

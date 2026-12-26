import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import type { BrowserWindow } from "electron";
import { PageLoad } from "../src/main/pageLoad";
import { APP_URL } from "../src/main/rendererProtocol";

/** A window that only records its loads, with the events PageLoad listens to. */
function fakeWindow(): { browser: BrowserWindow; contents: EventEmitter; loads: string[] } {
  const contents = new EventEmitter();
  const loads: string[] = [];
  const browser = Object.assign(new EventEmitter(), {
    webContents: contents,
    loadURL: (url: string) => {
      loads.push(url);
      contents.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false, url });
      return Promise.resolve();
    },
  });
  return { browser: browser as unknown as BrowserWindow, contents, loads };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a load replaced by a newer one (aborted, empty description) is not a failure", async () => {
  const { browser, contents, loads } = fakeWindow();
  const page = new PageLoad(browser);
  page.load();
  page.load(); // a reload while the first load runs: Electron reports the first as aborted
  contents.emit("did-fail-load", {}, -3, "", APP_URL, true);
  await sleep(400); // longer than the first retry would wait
  page.started();
  assert.deepEqual(loads, [APP_URL, APP_URL], "no extra load after the aborted one");
});

test("a real failure still loads again", async () => {
  const { browser, contents, loads } = fakeWindow();
  const page = new PageLoad(browser);
  page.load();
  contents.emit("did-fail-load", {}, -6, "ERR_FILE_NOT_FOUND", APP_URL, true);
  await sleep(400);
  page.started();
  assert.deepEqual(loads, [APP_URL, APP_URL], "one retry after a real failure");
});

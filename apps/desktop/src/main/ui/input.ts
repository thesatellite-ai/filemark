import type { WebContents } from "electron";
import type { UiButton } from "../../shared/requests/ui";
import { UserError } from "../errors";
import { log } from "../log";
import type { Key } from "./keys";

/**
 * Real mouse and keys for one window's page, sent inside this process (no
 * port). They go to the page, not through the Mac: the window can be covered,
 * minimised or behind other apps, the person's own mouse does not move, and
 * the keyboard stays with the app they use.
 */

/** Let go this long after the last action, so an open menu stays open between two commands. */
const KEEP_MS = 5 * 60_000;
const ANSWER_MS = 10_000;
const PROTOCOL = "1.3";

interface DragData {
  items: unknown[];
  dragOperationsMask: number;
}

export interface Point {
  x: number;
  y: number;
}

const BUTTON_BIT: Record<UiButton, number> = { left: 1, right: 2, middle: 4 };

export class Input {
  private static readonly all = new WeakMap<WebContents, Input>();
  private timer: NodeJS.Timeout | undefined;
  private dragged: ((data: DragData) => void) | null = null;

  static async of(contents: WebContents): Promise<Input> {
    let input = Input.all.get(contents);
    if (!input) {
      input = new Input(contents);
      Input.all.set(contents, input);
    }
    await input.hold();
    return input;
  }

  private constructor(private readonly contents: WebContents) {
    contents.debugger.on("message", (_event, method, params: { data?: DragData }) => {
      if (method === "Input.dragIntercepted" && params.data) this.dragged?.(params.data);
    });
    contents.debugger.on("detach", () => clearTimeout(this.timer));
    contents.once("destroyed", () => clearTimeout(this.timer));
  }

  private async hold(): Promise<void> {
    const { contents } = this;
    if (!contents.debugger.isAttached()) contents.debugger.attach(PROTOCOL);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.letGo(), KEEP_MS).unref();
    // A covered or minimised window draws and runs at full speed meanwhile.
    contents.setBackgroundThrottling(false);
    // The page acts as if it had the keyboard; the Mac's own focus stays where it is.
    await this.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    // Else a drag would start one on the Mac, under the person's real mouse.
    await this.send("Input.setInterceptDrags", { enabled: true });
  }

  private letGo(): void {
    if (this.contents.isDestroyed()) return;
    this.contents.setBackgroundThrottling(true);
    try {
      if (this.contents.debugger.isAttached()) this.contents.debugger.detach();
    } catch (err) {
      log("warn", "ui: could not let go of the window", err);
    }
  }

  async send(method: string, params: object = {}): Promise<Record<string, unknown>> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, fail) => {
      timer = setTimeout(() => fail(new UserError("internal", `The window did not take ${method} within ${ANSWER_MS / 1000} seconds. Look at it: filemark ui snapshot`)), ANSWER_MS);
    });
    try {
      return (await Promise.race([this.contents.debugger.sendCommand(method, params), late])) as Record<string, unknown>;
    } finally {
      clearTimeout(timer);
    }
  }

  private mouse(type: string, at: Point, more: object = {}): Promise<unknown> {
    return this.send("Input.dispatchMouseEvent", { type, ...at, ...more });
  }

  move(at: Point): Promise<unknown> {
    return this.mouse("mouseMoved", at);
  }

  async click(at: Point, button: UiButton, count: 1 | 2, modifiers = 0): Promise<void> {
    await this.mouse("mouseMoved", at, { modifiers });
    for (let clickCount = 1; clickCount <= count; clickCount++) {
      await this.mouse("mousePressed", at, { button, buttons: BUTTON_BIT[button], clickCount, modifiers });
      await this.mouse("mouseReleased", at, { button, buttons: 0, clickCount, modifiers });
    }
  }

  async press(key: Key): Promise<void> {
    const { code, number, text, modifiers, commands } = key;
    const base = { key: key.key, code, windowsVirtualKeyCode: number, nativeVirtualKeyCode: number, modifiers };
    await this.send("Input.dispatchKeyEvent", { type: text === undefined ? "rawKeyDown" : "keyDown", ...base, ...(text !== undefined && { text, unmodifiedText: text }), ...(commands.length && { commands }) });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  }

  insert(text: string): Promise<unknown> {
    return this.send("Input.insertText", { text });
  }

  /** False when the element did not start a drag. */
  async drag(from: Point, to: () => Promise<Point>): Promise<boolean> {
    const started = new Promise<DragData | null>((done) => {
      this.dragged = done;
      setTimeout(() => done(null), 1000);
    });
    const held = { button: "left", buttons: 1 };
    await this.mouse("mouseMoved", from);
    await this.mouse("mousePressed", from, { ...held, clickCount: 1 });
    // A few small steps, as a hand makes them, before the page starts the drag.
    for (const step of [3, 8, 14]) await this.mouse("mouseMoved", { x: from.x + step, y: from.y + step / 2 }, held);
    const target = await to();
    const data = await Promise.race([started, new Promise<null>((r) => setTimeout(() => r(null), 400))]);
    this.dragged = null;
    if (data) {
      for (const type of ["dragEnter", "dragOver", "dragOver"]) {
        await this.send("Input.dispatchDragEvent", { type, ...target, data });
        await new Promise((r) => setTimeout(r, 60));
      }
      await this.send("Input.dispatchDragEvent", { type: "drop", ...target, data });
    } else {
      // Something the page moves itself, such as the line between two parts.
      const steps = 6;
      for (let i = 1; i <= steps; i++) await this.mouse("mouseMoved", { x: from.x + ((target.x - from.x) * i) / steps, y: from.y + ((target.y - from.y) * i) / steps }, held);
    }
    await this.mouse("mouseReleased", target, { button: "left", buttons: 0, clickCount: 1 });
    return data !== null;
  }

  /** A PNG of the page, or of a part of it. */
  async picture(clip?: { x: number; y: number; width: number; height: number }): Promise<Buffer> {
    const { data } = await this.send("Page.captureScreenshot", { format: "png", ...(clip && { clip: { ...clip, scale: 1 } }) });
    return Buffer.from(String(data), "base64");
  }
}

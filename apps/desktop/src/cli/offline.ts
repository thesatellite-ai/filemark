import type { CliCall, CliResponse } from "../shared/contract";
import { answerRequest } from "../main/cliServer";
import { Commands } from "../main/commands";
import { setLogConsole } from "../main/log";
import { AppState } from "../main/state";
import { stateNotes } from "../main/stateFile";
import type { WindowManager } from "../main/windows";

/**
 * The window manager of an app that is not running: no project has a window.
 * Anything more than asking means the command needed the app, which a command
 * marked `reads` must not.
 */
function noWindows(): WindowManager {
  const closed: Partial<Record<keyof WindowManager, unknown>> = {
    all: () => [],
    isOpen: () => false,
    forProject: () => undefined,
    focused: () => undefined,
    fileListeners: new Set(),
  };
  return new Proxy(closed, {
    get(target, key) {
      if (Object.hasOwn(target, key)) return target[key as keyof WindowManager];
      throw new Error(`A command that only reads needed the running app (windows.${String(key)}).`);
    },
  }) as WindowManager;
}

/**
 * Answers a reading command with Filemark closed, from the files on disk,
 * through the same handlers the app runs. Writes nothing.
 */
export async function answerOffline(request: CliCall, home: string): Promise<CliResponse> {
  setLogConsole(false);
  const commands = new Commands(new AppState(home, true), noWindows());
  const answer = await answerRequest(request, commands);
  return stateNotes.length ? { ...answer, notes: [...(answer.notes ?? []), ...stateNotes] } : answer;
}

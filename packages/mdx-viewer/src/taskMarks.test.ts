import { describe, expect, it } from "vitest";
import type { StorageAdapter } from "@filemark/core";
import { holdTaskMarks, readMarks, setMark, taskKey, type Marks } from "./taskMarks";

/** Storage that answers late, in a different order each time, like a real one. */
function slowStorage(start: Record<string, unknown> = {}, kept: Record<string, unknown> = structuredClone(start)) {
  const calls = { get: 0, set: 0 };
  let n = 0;
  const later = <T,>(value: () => T): Promise<T> => new Promise((done) => setTimeout(() => done(value()), (n++ * 7) % 5));
  const storage: StorageAdapter = {
    get: <T,>(key: string) => (calls.get++, later(() => structuredClone(kept[key]) as T)),
    set: (key, value) => (calls.set++, later(() => void (kept[key] = structuredClone(value)))),
    delete: (key) => later(() => void delete kept[key]),
  };
  return { storage, kept, calls };
}

const FILE = "docs/plan.md";
const settle = () => new Promise((done) => setTimeout(done, 50));

describe("the reader's ticks of one document", () => {
  it("50 marks the file now matches go, and a tick made at that moment stays", async () => {
    const start: Marks = {};
    for (let i = 0; i < 50; i++) start[`L${i}`] = true;
    const { storage, kept, calls } = slowStorage({ [taskKey(FILE)]: start });
    const release = Array.from({ length: 51 }, () => holdTaskMarks(storage, FILE));
    // Each box drawn again because a program ticked its task in the file:
    // it reads the marks and drops its own, all at once.
    const boxes = Array.from({ length: 50 }, (_, i) =>
      readMarks(storage, FILE).then((marks) => (marks[`L${i}`] === true ? setMark(storage, FILE, `L${i}`, undefined) : undefined)),
    );
    // The reader ticks another task in between.
    await new Promise((done) => setTimeout(done, 1));
    const tick = setMark(storage, FILE, "L99", true);
    await Promise.all([...boxes, tick]);
    await settle();
    expect(kept[taskKey(FILE)]).toEqual({ L99: true });
    // One read for showing the whole document, and the writes go out
    // together (each reads the stored object fresh first).
    expect(calls.set).toBeLessThanOrEqual(3);
    expect(calls.get).toBe(1 + calls.set);
    release.forEach((done) => done());
  });

  it("is read again from storage once no box of the document is left", async () => {
    const { storage, kept } = slowStorage();
    const done = holdTaskMarks(storage, FILE);
    await setMark(storage, FILE, "L1", true);
    done();
    await settle();
    // Another page kept a tick since.
    kept[taskKey(FILE)] = { L1: true, L2: false };
    const again = holdTaskMarks(storage, FILE);
    expect(await readMarks(storage, FILE)).toEqual({ L1: true, L2: false });
    again();
  });

  it("two tabs on one file each keep their own tick", async () => {
    const store: Record<string, unknown> = { [taskKey(FILE)]: { L1: true } };
    // Two pages: each its own adapter (and so its own copy) over one store.
    const a = slowStorage({}, store).storage;
    const b = slowStorage({}, store).storage;
    const doneA = holdTaskMarks(a, FILE);
    const doneB = holdTaskMarks(b, FILE);
    expect(await readMarks(a, FILE)).toEqual({ L1: true });
    expect(await readMarks(b, FILE)).toEqual({ L1: true });
    await setMark(b, FILE, "L2", true);
    await setMark(a, FILE, "L3", false);
    // A's file now ticks L1 too, but B changed it since: B's newer value stays.
    await setMark(b, FILE, "L1", false);
    await setMark(a, FILE, "L1", undefined, true);
    await settle();
    expect(store[taskKey(FILE)]).toEqual({ L1: false, L2: true, L3: false });
    doneA();
    doneB();
  });

  it("a first read that fails wipes no stored tick, and a failed write waits for the next", async () => {
    const store: Record<string, unknown> = { [taskKey(FILE)]: { L1: true, L2: false } };
    const { storage } = slowStorage({}, store);
    let failRead = true;
    let failWrite = false;
    const flaky: StorageAdapter = {
      get: (key) => (failRead ? ((failRead = false), Promise.reject(new Error("busy"))) : storage.get(key)),
      set: (key, value) => (failWrite ? Promise.reject(new Error("busy")) : storage.set(key, value)),
      delete: (key) => storage.delete(key),
    };
    const done = holdTaskMarks(flaky, FILE);
    expect(await readMarks(flaky, FILE)).toEqual({});
    await setMark(flaky, FILE, "L3", true);
    await settle();
    expect(store[taskKey(FILE)]).toEqual({ L1: true, L2: false, L3: true });
    failWrite = true;
    await setMark(flaky, FILE, "L4", true);
    await settle();
    expect(store[taskKey(FILE)]).toEqual({ L1: true, L2: false, L3: true });
    failWrite = false;
    await setMark(flaky, FILE, "L5", false);
    await settle();
    expect(store[taskKey(FILE)]).toEqual({ L1: true, L2: false, L3: true, L4: true, L5: false });
    done();
  });
});

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hostStorage } from "../host";
import { KEYS, useLibrary } from "../store";

let narrow = false;
window.matchMedia = ((query: string) => ({ matches: narrow, media: query })) as typeof window.matchMedia;
const save = vi.spyOn(hostStorage, "set").mockResolvedValue(undefined);
const savedOpen = (): unknown[] => save.mock.calls.filter(([key]) => key === KEYS.ui).map(([, value]) => (value as { sidebarOpen: boolean }).sidebarOpen);
const shown = (): boolean => useLibrary.getState().sidebarOpen && !useLibrary.getState().sidebarDrawerClosed;

beforeEach(() => {
  narrow = false;
  useLibrary.setState({ sidebarOpen: true, sidebarDrawerClosed: false });
  save.mockClear();
});

describe("the sidebar drawer of a narrow window", () => {
  it("in a wide window the toggle is the saved setting", () => {
    useLibrary.getState().toggleSidebar();
    expect(useLibrary.getState().sidebarOpen).toBe(false);
    expect(savedOpen()).toEqual([false]);
  });

  it("in a narrow window the toggle only closes and opens the drawer", () => {
    narrow = true;
    useLibrary.getState().toggleSidebar();
    expect([useLibrary.getState().sidebarOpen, shown()]).toEqual([true, false]);
    useLibrary.getState().toggleSidebar();
    expect(shown()).toBe(true);
    expect(savedOpen()).toEqual([]);
  });

  it("closing the drawer keeps the setting; asking for the sidebar opens it again", () => {
    narrow = true;
    useLibrary.getState().closeSidebarDrawer();
    expect([useLibrary.getState().sidebarOpen, shown()]).toEqual([true, false]);
    expect(savedOpen()).toEqual([]);
    useLibrary.getState().setSidebarOpen(true);
    expect(shown()).toBe(true);
  });

  it("switching it off on purpose is still saved, also in a narrow window", () => {
    narrow = true;
    useLibrary.getState().setSidebarOpen(false);
    expect(savedOpen()).toEqual([false]);
    useLibrary.getState().toggleSidebar();
    expect([shown(), savedOpen()]).toEqual([true, [false, true]]);
  });
});

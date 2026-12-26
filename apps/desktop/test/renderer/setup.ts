import { vi } from "vitest";
import type { DesktopBridge } from "../../src/shared/contract";

// The preload script puts this on the window before any page code runs.
const bridge: Partial<DesktopBridge> = {
  windowAction: vi.fn(async () => undefined),
  storageGet: vi.fn(async () => null),
  storageSet: vi.fn(async () => undefined),
};
window.filemarkDesktop = bridge as DesktopBridge;

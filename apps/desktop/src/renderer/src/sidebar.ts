import { useLibrary } from "@/app/store";

// Reading mode hides the sidebar. In the desktop app, asking for the sidebar
// (⌘J, the top bar button, `filemark view set sidebar on`) leaves reading mode,
// so a key press never seems to do nothing. The extension keeps its own way.

/** Whether the sidebar is on screen, not only switched on. */
export const sidebarShown = (): boolean => {
  const s = useLibrary.getState();
  return s.sidebarOpen && !s.readingMode && !s.sidebarDrawerClosed;
};

/** Sets the saved setting; showing it leaves reading mode and opens a closed drawer. */
export function setSidebar(on: boolean): void {
  const s = useLibrary.getState();
  if (on && s.readingMode) s.toggleReadingMode();
  useLibrary.getState().setSidebarOpen(on);
}

/** Hides the sidebar when it is on screen, else shows it. In a narrow window
 *  this only opens or closes the drawer (see the store's toggleSidebar). */
export function toggleSidebar(): void {
  const s = useLibrary.getState();
  if (s.readingMode) setSidebar(true);
  else s.toggleSidebar();
}

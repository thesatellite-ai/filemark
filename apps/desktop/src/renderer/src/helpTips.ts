/** Things that are easy to miss. Each one is something the app really does. */
export const TIPS: { title: string; text: string }[] = [
  { title: "Keys without ⌘", text: "Keys such as R, F, ] and X work when you are not typing in a field. You can change them or turn them off in Settings, Shortcuts." },
  { title: "Drop a folder or a file", text: "On a project window, a folder is added to that project. On the start window or the Dock icon, it becomes a project of its own. A file opens in the project that has its folder." },
  { title: "Several folders in one project", text: "A project can hold folders from different places. Point at a folder's name in the sidebar for buttons to search in it, filter it, rename it or remove it. Nothing changes on disk." },
  { title: "A project without folders", text: "A new project needs only a name. Drop folders on its window later. A project also stays when you remove its last folder." },
  { title: "Tabs", text: "Drag a tab to move it. Click it with the middle button to close it. Closed tabs can be reopened, last one first." },
  { title: "Right-click a file in the sidebar", text: "Copy its name or path, open it in your editor, or show it in Finder." },
  { title: "Live reload", text: "When a file changes on disk, the page updates by itself and stays where you were reading. New and deleted files show up in the sidebar. If an open file is deleted, its tab waits and comes back with the file." },
  { title: "Search in one folder", text: "In the search field, type @ and pick a folder." },
  { title: "Open at a line or heading", text: "From the terminal: filemark open notes.md:120, or filemark open notes.md --heading \"Build order\"." },
  { title: "Links between files", text: "A link to another file in the project opens it in a tab. Add #heading to the link to land on that heading." },
  { title: "Tick a task", text: "The tick is kept by Filemark. Your file is not changed." },
  { title: "Notes", text: "Select text in a document to add a note to it. Copy all notes at once from the notes panel. Notes are gone when you leave the file, so copy them first." },
  { title: "Revision mode", text: "Filemark keeps the last 5 versions of the file while it changes, so you can see what is different." },
  { title: "Every project has its own window", text: "Close a window and open the project again later: its tabs and your place in each file are still there." },
];
